import type { AccessService } from '../access/service.js';
import { AffineError, type DocAccess, type Member } from '../affine/api.js';
import type { Bot } from '../affine/bot.js';
import type { NameResolver } from '../assignees/names.js';
import type { AssigneeNames } from '../assignees/service.js';
import type { Config } from '../config.js';
import type { Database, Row } from '../db/index.js';
import { errorInfo, type Logger } from '../log.js';
import {
  type DocVisibility,
  loadCards,
  loadDocs,
  mayRead,
} from '../reports/cards.js';
import { mayEdit } from '../slack/actions.js';
import { changeBlocks, summaryBlocks } from '../slack/blocks.js';
import { SlackError } from '../slack/client.js';
import {
  asText,
  changeLines,
  changesMessage,
  netChanges,
  summaryMessage,
} from '../slack/messages.js';
import { dueSummaries, type SummaryKind } from '../slack/schedule.js';
import type { SlackService, SlackSettings } from '../slack/service.js';
import { type OutboxCard, readersOf } from '../tracker/store.js';

const MAX_ATTEMPTS = 8;

interface NotifierDeps {
  config: Pick<
    Config,
    'PUBLIC_URL' | 'NOTIFY_GROUP_MS' | 'NOTIFY_TICK_MS' | 'SLACK_SIGNING_SECRET'
  >;
  db: Database;
  bot: Pick<Bot, 'members'>;
  /** Asks AFFiNE who may read a doc now. */
  docAccess: (workspaceId: string, docId: string) => Promise<DocAccess>;
  slack: SlackService;
  names: AssigneeNames;
  access: AccessService;
  log: Logger;
}

type Outcome =
  | { state: 'sent' | 'dropped' | 'failed' | 'unknown' }
  | { state: 'later'; delayMs: number };

/**
 * Sends queued changes and the summaries.
 *
 * Every message is marked `sending` before Slack is called. If the service dies
 * in between, nobody knows whether Slack got it. It is then given up: a lost
 * message is better than the same one twice.
 */
export class Notifier {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly deps: NotifierDeps) {}

  async start() {
    const { db } = this.deps;
    await db.query(
      "UPDATE outbox SET state = 'unknown', settled_at = now() WHERE state = 'sending'"
    );
    await db.query(
      "UPDATE summary_deliveries SET state = 'unknown', updated_at = now() WHERE state = 'sending'"
    );
    this.timer = setInterval(() => {
      this.running ??= this.tick().finally(() => (this.running = undefined));
    }, this.deps.config.NOTIFY_TICK_MS);
  }

  async stop() {
    clearInterval(this.timer);
    await this.running;
  }

  async tick(now = Date.now()) {
    const { db, log, slack } = this.deps;
    try {
      const { rows } = await db.query(
        `SELECT s.workspace_id, s.schedule_changed_at, w.last_synced_at
         FROM slack_settings s JOIN workspaces w USING (workspace_id) WHERE s.enabled`
      );
      for (const row of rows) {
        const workspaceId: string = row.workspace_id;
        try {
          const settings = await slack.settings(workspaceId);
          await this.sendChanges(workspaceId, settings);
          await this.sendSummaries(workspaceId, settings, row, now);
        } catch (error) {
          log.error(
            { ...errorInfo(error), workspaceId },
            'notifications failed'
          );
        }
      }
      // Switched off in the meantime: do not send old news when it comes back.
      await db.query(
        `UPDATE outbox SET state = 'dropped', settled_at = now()
         WHERE state = 'pending' AND workspace_id NOT IN
           (SELECT workspace_id FROM slack_settings WHERE enabled)`
      );
      // Titles are not needed after sending. The history has its own copy.
      await db.query(
        "DELETE FROM outbox WHERE state <> 'pending' AND settled_at < now() - interval '30 days'"
      );
    } catch (error) {
      log.error(errorInfo(error), 'notifications failed');
    }
  }

  private messageContext(
    workspaceId: string,
    settings: SlackSettings,
    members: Member[],
    names: NameResolver
  ) {
    const everybody = new Map(members.map(({ id, name }) => [id, name]));
    return {
      workspaceId,
      publicUrl: this.deps.config.PUBLIC_URL,
      zone: settings.timezone,
      nameOf: (id: string) =>
        names.label(id) ?? everybody.get(id) ?? 'former member',
    };
  }

  /**
   * Board docs with the roles AFFiNE has for them at this moment. What was
   * stored may be old when the connection was lost, and a message cannot be
   * taken back. Without an answer nothing is sent.
   */
  private async docsNow(workspaceId: string, only?: Set<string>) {
    const docs: (DocVisibility & { access?: DocAccess })[] = [];
    for (const doc of await loadDocs(this.deps.db, workspaceId)) {
      if (only && !only.has(doc.docId)) continue;
      if (doc.state === 'deleted') {
        docs.push(doc);
        continue;
      }
      try {
        const access = await this.deps.docAccess(workspaceId, doc.docId);
        docs.push({ ...doc, ...readersOf(access), access });
      } catch (error) {
        // The bot may not read it any more: nobody hears about it from here.
        if (!(error instanceof AffineError) || !error.denied) throw error;
      }
    }
    return docs;
  }

  /**
   * Which cards of these docs the member can mark done from Slack. None when the
   * Slack app is not set up for buttons: they would do nothing.
   */
  private async doneCheck(
    workspaceId: string,
    member: Member,
    docs: (DocVisibility & { access?: DocAccess })[]
  ) {
    if (!this.deps.config.SLACK_SIGNING_SECRET) return () => false;
    const { rows } = await this.deps.db.query(
      'SELECT done_statuses FROM workspaces WHERE workspace_id = $1',
      [workspaceId]
    );
    const key = (name: string) => name.trim().toLowerCase();
    const done = new Set<string>((rows[0]?.done_statuses ?? []).map(key));
    const editable = new Set(
      docs
        .filter(({ access }) => access && mayEdit(access, member))
        .map(({ docId }) => docId)
    );
    return ({ docId, status }: { docId: string; status: string | null }) =>
      editable.has(docId) && (status === null || !done.has(key(status)));
  }

  // Changes -----------------------------------------------------------------

  /**
   * Pending changes by the person who should hear about them. A name on a board
   * and the member it means are the same person and get one message.
   */
  private async waiting(workspaceId: string) {
    const { db, bot, names } = this.deps;
    const { rows } = await db.query(
      `SELECT target, extract(epoch FROM now() - min(created_at)) * 1000 AS age,
         max(next_attempt_at) <= now() AS ready
       FROM outbox WHERE workspace_id = $1 AND state = 'pending'
       GROUP BY target ORDER BY min(created_at)`,
      [workspaceId]
    );
    if (!rows.length) return [];
    const members = await bot.members(workspaceId);
    const resolver = await names.resolver(workspaceId, members);
    const groups = new Map<
      string,
      { target: string; targets: string[]; age: number; ready: boolean }
    >();
    for (const row of rows) {
      const stored: string = row.target;
      const target =
        stored === 'channel'
          ? stored
          : `user:${resolver.person(stored.slice('user:'.length))}`;
      const group = groups.get(target) ?? {
        target,
        targets: [],
        age: 0,
        ready: true,
      };
      group.targets.push(stored);
      group.age = Math.max(group.age, Number(row.age));
      group.ready &&= row.ready;
      groups.set(target, group);
    }
    return [...groups.values()];
  }

  private async sendChanges(workspaceId: string, settings: SlackSettings) {
    const { db, config } = this.deps;
    for (const group of await this.waiting(workspaceId)) {
      const { target, targets } = group;
      if (!group.ready || group.age < config.NOTIFY_GROUP_MS) continue;
      const { rows } = await db.query(
        `UPDATE outbox SET state = 'sending', attempts = attempts + 1
         WHERE workspace_id = $1 AND target = ANY($2) AND state = 'pending' RETURNING *`,
        [workspaceId, targets]
      );
      if (!rows.length) continue;
      rows.sort((a, b) => a.id - b.id);
      const outcome = await this.attempt(
        () => this.sendGroup(workspaceId, settings, target, rows),
        Math.max(...rows.map(row => row.attempts)),
        { workspaceId, kind: 'changes' }
      );
      const ids = rows.map(({ id }) => id);
      if (outcome.state === 'later') {
        await db.query(
          `UPDATE outbox SET state = 'pending', next_attempt_at = now() + $2 * interval '1 millisecond'
           WHERE id = ANY($1)`,
          [ids, outcome.delayMs]
        );
      } else {
        await db.query(
          'UPDATE outbox SET state = $2, settled_at = now() WHERE id = ANY($1)',
          [ids, outcome.state]
        );
      }
    }
  }

  private async sendGroup(
    workspaceId: string,
    settings: SlackSettings,
    target: string,
    rows: Row[]
  ): Promise<'sent' | 'dropped'> {
    const { slack, bot, names } = this.deps;
    const members = await bot.members(workspaceId);
    const resolver = await names.resolver(workspaceId, members);
    const withPeople = (card: OutboxCard | null) =>
      card && { ...card, assigneeIds: resolver.people(card.assigneeIds) };
    const docs = new Map(
      (
        await this.docsNow(workspaceId, new Set(rows.map(row => row.doc_id)))
      ).map(doc => [doc.docId, doc])
    );
    const context = this.messageContext(
      workspaceId,
      settings,
      members,
      resolver
    );
    const visibleRows = (visible: (doc: DocVisibility) => boolean) =>
      rows.filter(row => {
        const doc = docs.get(row.doc_id);
        return doc !== undefined && visible(doc);
      });
    const changesIn = (visible: (doc: DocVisibility) => boolean) =>
      netChanges(
        visibleRows(visible)
          .filter(row => row.note === null)
          .map(row => ({
            docId: row.doc_id,
            cardId: row.card_id,
            kind: row.kind,
            before: withPeople(row.before),
            after: withPeople(row.after),
          }))
      );

    if (target === 'channel') {
      if (!settings.updatesChannelId) return 'dropped';
      const text = changesMessage(
        changesIn(doc => doc.openToAll),
        context
      );
      if (!text) return 'dropped';
      await (
        await slack.client(workspaceId)
      ).post(settings.updatesChannelId, text);
      return 'sent';
    }
    const userId = target.slice('user:'.length);
    // Not found: they left, or it is a name that no member is matched with.
    const member = members.find(({ id }) => id === userId);
    if (!member || !settings.dmTaskUpdatesEnabled) return 'dropped';
    if (!(await slack.preference(workspaceId, userId)).taskUpdates)
      return 'dropped';
    if (!(await this.wantsDirect(workspaceId, member))) return 'dropped';
    const lines = changeLines(
      changesIn(doc => mayRead(doc, member)),
      context,
      userId,
      visibleRows(doc => mayRead(doc, member))
        // A name on the board can mean the author as well.
        .filter(row => row.note !== null && row.note.actorId !== userId)
        .map(row => ({
          docId: row.doc_id,
          cardId: row.card_id,
          kind: row.kind,
          note: row.note,
        }))
    );
    const text = asText(lines, userId);
    if (!text) return 'dropped';
    const slackUserId = await slack.slackUserOf(workspaceId, member);
    if (!slackUserId) return 'dropped';
    const blocks = this.deps.config.SLACK_SIGNING_SECRET
      ? changeBlocks(
          lines,
          workspaceId,
          userId,
          await this.doneCheck(workspaceId, member, [...docs.values()])
        )
      : undefined;
    await (await slack.client(workspaceId)).post(slackUserId, text, blocks);
    return 'sent';
  }

  private wantsDirect(workspaceId: string, member: Member) {
    const subject = { userId: member.id, role: member.role };
    return this.deps.access.can(workspaceId, subject, 'slack.personal');
  }

  /** Runs one send and decides what its failure means. */
  private async attempt(
    send: () => Promise<'sent' | 'dropped'>,
    attempts: number,
    about: object
  ): Promise<Outcome> {
    try {
      return { state: await send() };
    } catch (error) {
      this.deps.log.warn(
        { ...errorInfo(error), ...about },
        'Slack message not sent'
      );
      if (error instanceof SlackError) {
        if (error.outcome === 'unknown') return { state: 'unknown' };
        if (error.outcome === 'no') return { state: 'failed' };
      }
      // Everything else failed before the message was handed to Slack.
      if (attempts >= MAX_ATTEMPTS) return { state: 'failed' };
      const wait = error instanceof SlackError ? error.retryAfterMs : 0;
      return {
        state: 'later',
        delayMs: Math.max(wait, 15_000 * 2 ** (attempts - 1)),
      };
    }
  }

  // Summaries ---------------------------------------------------------------

  private async sendSummaries(
    workspaceId: string,
    settings: SlackSettings,
    row: Row,
    now: number
  ) {
    // Before the first look at the boards every summary would be empty.
    if (!row.last_synced_at) return;
    const { bot, db, names } = this.deps;
    const due = dueSummaries(
      { ...settings, changedAt: row.schedule_changed_at.getTime() },
      now
    );
    for (const { kind, localDate } of due) {
      const { rows } = await db.query(
        `SELECT target, state, next_attempt_at <= now() AS ready FROM summary_deliveries
         WHERE workspace_id = $1 AND kind = $2 AND local_date = $3`,
        [workspaceId, kind, localDate]
      );
      const settled = new Set(
        rows
          .filter(r => r.state !== 'retry' || !r.ready)
          .map(r => r.target as string)
      );
      const members = await bot.members(workspaceId);
      const targets = [
        ...(settings.summaryChannelId ? ['channel'] : []),
        ...(settings.dmSummaryEnabled
          ? members.map(({ id }) => `user:${id}`)
          : []),
      ].filter(target => !settled.has(target));
      if (!targets.length) continue;

      const docs = await this.docsNow(workspaceId);
      const resolver = await names.resolver(workspaceId, members);
      const cards = resolver.cards(
        await loadCards(
          db,
          workspaceId,
          docs.map(({ docId }) => docId)
        )
      );
      const context = {
        ...this.messageContext(workspaceId, settings, members, resolver),
        channelShows: settings.channelShows,
        kind,
        now,
        dataAt: row.last_synced_at.getTime() as number,
      };
      const messageFor = (
        visible: (doc: DocVisibility) => boolean,
        reader?: string,
        canMarkDone?: Awaited<ReturnType<Notifier['doneCheck']>>
      ) => {
        const ids = new Set(docs.filter(visible).map(({ docId }) => docId));
        const visibleCards = cards.filter(card => ids.has(card.docId));
        const text = summaryMessage(visibleCards, context, reader);
        const blocks = summaryBlocks(
          visibleCards,
          context,
          reader,
          canMarkDone
        );
        return text && blocks ? { text, blocks } : null;
      };
      for (const target of targets) {
        await this.deliverSummary(
          workspaceId,
          kind,
          localDate,
          target,
          async () => {
            const { slack } = this.deps;
            if (target === 'channel') {
              const { text, blocks } = messageFor(doc => doc.openToAll)!;
              await (
                await slack.client(workspaceId)
              ).post(settings.summaryChannelId!, text, blocks);
              return 'sent';
            }
            const member = members.find(({ id }) => `user:${id}` === target)!;
            const preference = await slack.preference(workspaceId, member.id);
            if (
              !(kind === 'morning'
                ? preference.morningSummary
                : preference.eveningSummary)
            ) {
              return 'dropped';
            }
            if (!(await this.wantsDirect(workspaceId, member)))
              return 'dropped';
            const message = messageFor(
              doc => mayRead(doc, member),
              member.id,
              await this.doneCheck(workspaceId, member, docs)
            );
            if (!message) return 'dropped';
            const slackUserId = await slack.slackUserOf(workspaceId, member);
            if (!slackUserId) return 'dropped';
            await (
              await slack.client(workspaceId)
            ).post(slackUserId, message.text, message.blocks);
            return 'sent';
          }
        );
      }
    }
  }

  private async deliverSummary(
    workspaceId: string,
    kind: SummaryKind,
    localDate: string,
    target: string,
    send: () => Promise<'sent' | 'dropped'>
  ) {
    const { db } = this.deps;
    const key = [workspaceId, kind, localDate, target];
    // The primary key makes sure that only one process gets to send this.
    const { rows } = await db.query(
      `INSERT INTO summary_deliveries (workspace_id, kind, local_date, target, state)
       VALUES ($1, $2, $3, $4, 'sending')
       ON CONFLICT (workspace_id, kind, local_date, target) DO UPDATE
         SET state = 'sending', attempts = summary_deliveries.attempts + 1, updated_at = now()
         WHERE summary_deliveries.state = 'retry'
       RETURNING attempts`,
      key
    );
    if (!rows[0]) return;
    const outcome = await this.attempt(send, rows[0].attempts, {
      workspaceId,
      kind,
    });
    await db.query(
      `UPDATE summary_deliveries SET state = $5, updated_at = now(),
         next_attempt_at = now() + $6 * interval '1 millisecond'
       WHERE workspace_id = $1 AND kind = $2 AND local_date = $3 AND target = $4`,
      [
        ...key,
        outcome.state === 'later' ? 'retry' : outcome.state,
        outcome.state === 'later' ? outcome.delayMs : 0,
      ]
    );
  }
}
