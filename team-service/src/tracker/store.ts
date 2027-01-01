import type { DocAccess } from '../affine/api.js';
import type { Card, ScreenNames } from '../board/read.js';
import { cardChanges, type FieldChange } from '../cards/changes.js';
import {
  type Accepted,
  isProtected,
  normalValue,
  type ProtectedSettings,
  type StoredColumn,
} from '../cards/protected.js';
import type { Database, Queryable, Row } from '../db/index.js';
import {
  advance,
  type CardEvent,
  changeTime,
  type EventType,
  type Progress,
  replay,
  sameFields,
  sameSnapshot,
  type Snapshot,
} from './rules.js';

export interface TrackedBoard {
  id: string;
  title: string;
  statuses: string[];
  /** Names to choose from, on boards that do not use members. */
  assigneeNames: string[];
  columns?: StoredColumn[];
}

export interface DocObservation {
  docId: string;
  storageId: string;
  title: string;
  trashed: boolean;
  /** When the doc was created, from the workspace's list of docs. */
  createdAt: number | null;
  /** Time of the doc's last change, by AFFiNE's clock. */
  clock: number;
  boards: TrackedBoard[];
  cards: Card[];
  /** Needed for docs with a board. */
  access?: DocAccess;
  /** Who changed the doc since the last look. Empty when that is unknown. */
  editorIds?: string[];
}

/** A card as it is stored in `outbox.before` and `outbox.after`. */
export interface OutboxCard extends Snapshot {
  fields: Record<string, string>;
  screens?: ScreenNames;
}

export type ChangeKind = 'created' | 'changed' | 'deleted' | 'restored';

const READ_ROLES = new Set([
  'Owner',
  'Manager',
  'Editor',
  'Commenter',
  'Reader',
]);

/**
 * Every member can read a doc unless its default role takes that away. AFFiNE
 * does not accept "no access" for a single person, only for everybody.
 */
export const readersOf = ({ defaultRole, grants }: DocAccess) => ({
  openToAll:
    READ_ROLES.has(defaultRole) &&
    grants.every(({ role }) => READ_ROLES.has(role)),
  readerIds: grants
    .filter(({ role }) => READ_ROLES.has(role))
    .map(({ userId }) => userId),
});

const MINUTE = 60_000;
const ms = (value: Date | null) => value?.getTime() ?? null;
const date = (value: number | null) =>
  value === null ? null : new Date(value);

const snapshotOf = (card: Card): Snapshot => ({
  title: card.title,
  status: card.status,
  assigneeIds: card.assigneeIds,
  due: card.due,
});

const storedCard = (row: Row): OutboxCard => ({
  title: row.title,
  status: row.status,
  assigneeIds: row.assignee_ids,
  due: ms(row.due),
  fields: row.fields,
});

const storedProgress = (row: Row): Progress => ({
  done: row.done,
  status: row.status,
  closure: row.closed_at && {
    at: row.closed_at.getTime(),
    assigneeIds: row.closed_assignee_ids ?? [],
    due: ms(row.closed_due),
    from: row.closed_from,
  },
});

export class TrackerStore {
  constructor(private readonly db: Database) {}

  /**
   * Compares a doc with what is stored, updates the cards and the history and
   * queues messages, all in one transaction. After a crash the same comparison
   * runs again and finds either all of it or nothing.
   */
  async record(workspaceId: string, doc: DocObservation, now = Date.now()) {
    await this.db.transaction(async tx => {
      const { rows: workspaces } = await tx.query(
        'SELECT * FROM workspaces WHERE workspace_id = $1 FOR UPDATE',
        [workspaceId]
      );
      const workspace = workspaces[0];
      if (!workspace) throw new Error('Workspace is not registered');
      const { rows: docs } = await tx.query(
        'SELECT * FROM docs WHERE workspace_id = $1 AND doc_id = $2',
        [workspaceId, doc.docId]
      );
      const known = docs[0];
      const access = doc.access && readersOf(doc.access);
      // A board that is first met in the trash is left for when it comes back.
      const isBoard =
        known?.is_board === true || (doc.boards.length > 0 && !doc.trashed);
      await tx.query(
        `INSERT INTO docs (workspace_id, doc_id, title, state, is_board, open_to_all, reader_ids, clock, seen_at, storage_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (workspace_id, doc_id) DO UPDATE SET
           title = excluded.title, state = excluded.state, hidden_at = NULL, read_again = false, is_board = excluded.is_board,
           open_to_all = excluded.open_to_all, reader_ids = excluded.reader_ids,
           clock = excluded.clock, seen_at = excluded.seen_at, storage_id = excluded.storage_id`,
        [
          workspaceId,
          doc.docId,
          doc.title,
          doc.trashed ? 'trashed' : 'active',
          isBoard,
          access?.openToAll ?? false,
          access?.readerIds ?? [],
          doc.clock,
          new Date(now),
          doc.storageId,
        ]
      );
      if (!isBoard) return;

      const { rows: boardRows } = await tx.query(
        'SELECT board_id, columns FROM boards WHERE workspace_id = $1 AND doc_id = $2',
        [workspaceId, doc.docId]
      );
      const columnsBefore = new Map<string, StoredColumn[]>(
        boardRows.map(row => [row.board_id, row.columns])
      );
      const columnsNow = new Map(
        doc.boards.map(board => [board.id, board.columns ?? []])
      );
      const settings: ProtectedSettings = {
        dueDate: workspace.protect_due,
        names: workspace.protected_names,
      };
      const acceptedOf = (card: Card) =>
        Object.fromEntries(
          (columnsNow.get(card.boardId) ?? [])
            .filter(column => isProtected(column, settings))
            .map(({ id, type }): [string, Accepted] => [
              id,
              { type, value: normalValue(card.cells[id]) },
            ])
        );
      const editorIds = doc.editorIds ?? [];

      await tx.query(
        'DELETE FROM boards WHERE workspace_id = $1 AND doc_id = $2',
        [workspaceId, doc.docId]
      );
      for (const board of doc.boards) {
        await tx.query(
          'INSERT INTO boards (workspace_id, doc_id, board_id, title, statuses, assignee_names, columns) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [
            workspaceId,
            doc.docId,
            board.id,
            board.title,
            board.statuses,
            board.assigneeNames,
            JSON.stringify(board.columns ?? []),
          ]
        );
      }

      // The first look at a board, and the first one after the bot could not
      // read it, only notes what is there.
      const firstLook = !known?.is_board;
      const silent =
        firstLook || known?.state === 'hidden' || known?.read_again === true;
      const isNew =
        firstLook &&
        (known?.state === 'active' ||
          (doc.createdAt !== null &&
            workspace.tracked_since !== null &&
            doc.createdAt >= workspace.tracked_since.getTime()));
      const { rows } = await tx.query(
        'SELECT * FROM cards WHERE workspace_id = $1 AND doc_id = $2',
        [workspaceId, doc.docId]
      );
      const stored = new Map(rows.map(row => [row.card_id as string, row]));
      const present = doc.trashed ? [] : doc.cards;
      const doneStatuses: string[] = workspace.done_statuses;
      const write = new CardWriter(tx, workspaceId, doc.docId, now);
      const outbox = await Outbox.open(tx, workspaceId, doc.docId, silent);

      const unchanged: string[] = [];
      for (const card of present) {
        const row = stored.get(card.id);
        stored.delete(card.id);
        const snapshot = snapshotOf(card);
        const after: OutboxCard = {
          ...snapshot,
          fields: card.fields,
          ...(card.screens && { screens: card.screens }),
        };
        if (!row) {
          const type = firstLook ? 'baseline' : 'created';
          // On a watched board the card appeared since the last look, whatever
          // the age of the text it was made from is.
          const lastLook = firstLook ? 0 : (ms(known?.seen_at ?? null) ?? 0);
          // A card older than its doc came from a copy or a sample page. Its
          // date says nothing about the work here.
          const claimed =
            firstLook &&
            card.createdAt !== null &&
            doc.createdAt !== null &&
            card.createdAt < doc.createdAt - MINUTE
              ? null
              : card.createdAt;
          const createdAt =
            firstLook && !isNew && claimed === null
              ? null
              : changeTime(claimed, doc.clock, lastLook, now);
          const progress = advance(null, snapshot, now, doneStatuses);
          await write.card(card, progress, {
            createdAt,
            deletedAt: null,
            isNew: true,
            accepted: acceptedOf(card),
          });
          await write.event(
            card.id,
            type,
            firstLook ? now : (createdAt ?? now),
            after,
            firstLook ? [] : card.createdBy ? [card.createdBy] : editorIds
          );
          await outbox.add('created', card.id, null, after);
          continue;
        }
        const before = storedCard(row);
        const changed = !sameSnapshot(before, snapshot);
        const restored = row.deleted_at !== null;
        const accepted = acceptedOf(card);
        const changes = cardChanges(
          before,
          after,
          columnsBefore.get(row.board_id) ?? [],
          columnsNow.get(card.boardId) ?? []
        );
        if (
          !changed &&
          !restored &&
          row.board_id === card.boardId &&
          sameFields(before.fields, card.fields) &&
          sameAccepted(row.protected_values, accepted) &&
          (row.created_by !== null || card.createdBy === null) &&
          !known?.read_again
        ) {
          unchanged.push(card.id);
          continue;
        }
        const at = changeTime(
          before.status === card.status ? null : card.statusSince,
          doc.clock,
          row.last_seen_at.getTime(),
          now
        );
        const progress = advance(
          storedProgress(row),
          snapshot,
          at,
          doneStatuses
        );
        await write.card(card, progress, {
          createdAt: ms(row.created_at),
          deletedAt: null,
          isNew: false,
          accepted,
        });
        if (changed || restored || changes.length) {
          await write.event(
            card.id,
            restored ? 'restored' : 'changed',
            at,
            after,
            editorIds,
            changes
          );
        }
        if (restored) await outbox.add('restored', card.id, null, after);
        else await outbox.add('changed', card.id, before, after);
      }

      await write.seen(unchanged);

      for (const [cardId, row] of stored) {
        if (row.deleted_at) continue;
        const { fields, ...snapshot } = storedCard(row);
        const at = changeTime(null, doc.clock, row.last_seen_at.getTime(), now);
        await tx.query(
          `UPDATE cards SET deleted_at = $4, last_seen_at = $5
           WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3`,
          [workspaceId, doc.docId, cardId, new Date(at), new Date(now)]
        );
        await write.event(
          cardId,
          'deleted',
          at,
          { ...snapshot, fields },
          editorIds
        );
        await outbox.add('deleted', cardId, { ...snapshot, fields }, null);
      }
    });
  }

  /** The doc is gone or the bot lost access. */
  async docUnavailable(
    workspaceId: string,
    docId: string,
    state: 'deleted' | 'hidden',
    now = Date.now()
  ) {
    await this.db.transaction(async tx => {
      await tx.query(
        'SELECT 1 FROM workspaces WHERE workspace_id = $1 FOR UPDATE',
        [workspaceId]
      );
      const { rowCount } = await tx.query(
        `UPDATE docs SET state = $3, clock = 0, hidden_at = CASE WHEN $3 = 'hidden' THEN $4::timestamptz END
         WHERE workspace_id = $1 AND doc_id = $2 AND state <> 'deleted' AND state <> $3`,
        [workspaceId, docId, state, new Date(now)]
      );
      if (!rowCount || state === 'hidden') return;
      const { rows } = await tx.query(
        `UPDATE cards SET deleted_at = $3, last_seen_at = $3
         WHERE workspace_id = $1 AND doc_id = $2 AND deleted_at IS NULL RETURNING *`,
        [workspaceId, docId, new Date(now)]
      );
      const write = new CardWriter(tx, workspaceId, docId, now);
      const outbox = await Outbox.open(tx, workspaceId, docId, false);
      for (const row of rows) {
        const { fields, ...snapshot } = storedCard(row);
        await write.event(row.card_id, 'deleted', now, { ...snapshot, fields });
        await outbox.add('deleted', row.card_id, { ...snapshot, fields }, null);
      }
    });
  }

  /**
   * When a doc is deleted, its content can go a moment before its entry in the
   * list of docs. It then looks hidden at first. Docs that were hidden for
   * longer stay hidden, so that deleting a private doc never brings it back.
   */
  async settleDeletedDocs(workspaceId: string, listedDocIds: string[]) {
    const { rows } = await this.db.query(
      `SELECT doc_id FROM docs WHERE workspace_id = $1 AND state = 'hidden'
         AND hidden_at > now() - interval '10 minutes' AND doc_id <> ALL($2)`,
      [workspaceId, listedDocIds]
    );
    for (const { doc_id } of rows)
      await this.docUnavailable(workspaceId, doc_id, 'deleted');
  }

  async updateAccess(workspaceId: string, docId: string, access: DocAccess) {
    const { openToAll, readerIds } = readersOf(access);
    await this.db.query(
      `UPDATE docs SET open_to_all = $3, reader_ids = $4
       WHERE workspace_id = $1 AND doc_id = $2`,
      [workspaceId, docId, openToAll, readerIds]
    );
  }

  /**
   * Changes the done statuses and works out every closing again from history,
   * so that old and new cards follow the same list.
   */
  async setDoneStatuses(workspaceId: string, doneStatuses: string[]) {
    await this.db.transaction(async tx => {
      await tx.query(
        'UPDATE workspaces SET done_statuses = $2 WHERE workspace_id = $1',
        [workspaceId, doneStatuses]
      );
      const { rows } = await tx.query(
        `SELECT doc_id, card_id, type, at, snapshot FROM card_events
         WHERE workspace_id = $1 ORDER BY doc_id, card_id, id`,
        [workspaceId]
      );
      const histories = new Map<string, { row: Row; events: CardEvent[] }>();
      for (const row of rows) {
        const key = JSON.stringify([row.doc_id, row.card_id]);
        const history = histories.get(key) ?? { row, events: [] };
        history.events.push({
          type: row.type,
          at: row.at.getTime(),
          snapshot: row.snapshot,
        });
        histories.set(key, history);
      }
      for (const { row, events } of histories.values()) {
        const { done, closure } = replay(events, doneStatuses);
        await tx.query(
          `UPDATE cards SET done = $4, closed_at = $5, closed_assignee_ids = $6, closed_due = $7,
             closed_from = $8
           WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3`,
          [
            workspaceId,
            row.doc_id,
            row.card_id,
            done,
            date(closure?.at ?? null),
            closure?.assigneeIds ?? null,
            date(closure?.due ?? null),
            closure?.from ?? null,
          ]
        );
      }
    });
  }
}

const sameAccepted = (
  a: Record<string, Accepted>,
  b: Record<string, Accepted>
) => {
  const ids = Object.keys(a);
  return (
    ids.length === Object.keys(b).length &&
    ids.every(
      id =>
        b[id]?.type === a[id]!.type &&
        JSON.stringify(b[id].value) === JSON.stringify(a[id]!.value)
    )
  );
};

class CardWriter {
  constructor(
    private readonly tx: Queryable,
    private readonly workspaceId: string,
    private readonly docId: string,
    private readonly now: number
  ) {}

  async card(
    card: Card,
    { done, closure }: Progress,
    {
      createdAt,
      deletedAt,
      isNew,
      accepted,
    }: {
      createdAt: number | null;
      deletedAt: number | null;
      isNew: boolean;
      accepted: Record<string, Accepted>;
    }
  ) {
    const values = [
      this.workspaceId,
      this.docId,
      card.id,
      card.boardId,
      card.title,
      card.status,
      card.assigneeIds,
      date(card.due),
      JSON.stringify(card.fields),
      done,
      date(createdAt),
      new Date(this.now),
      date(closure?.at ?? null),
      closure?.assigneeIds ?? null,
      date(closure?.due ?? null),
      date(deletedAt),
      card.priority,
      card.progress,
      closure?.from ?? null,
      card.createdBy,
      JSON.stringify(accepted),
    ];
    await this.tx.query(
      isNew
        ? `INSERT INTO cards (workspace_id, doc_id, card_id, board_id, title, status, assignee_ids,
             due, fields, done, created_at, first_seen_at, last_seen_at, closed_at,
             closed_assignee_ids, closed_due, deleted_at, priority, progress, closed_from,
             created_by, protected_values)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`
        : `UPDATE cards SET board_id = $4, title = $5, status = $6, assignee_ids = $7, due = $8,
             fields = $9, done = $10, created_at = $11, last_seen_at = $12, closed_at = $13,
             closed_assignee_ids = $14, closed_due = $15, deleted_at = $16,
             priority = $17, progress = $18, closed_from = $19,
             created_by = coalesce(created_by, $20), protected_values = $21
           WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3`,
      values
    );
  }

  async seen(cardIds: string[]) {
    await this.tx.query(
      `UPDATE cards SET last_seen_at = $4
       WHERE workspace_id = $1 AND doc_id = $2 AND card_id = ANY($3)`,
      [this.workspaceId, this.docId, cardIds, new Date(this.now)]
    );
  }

  async event(
    cardId: string,
    type: EventType,
    at: number,
    snapshot: OutboxCard,
    actorIds: string[] = [],
    changes: FieldChange[] = []
  ) {
    await this.tx.query(
      `INSERT INTO card_events (workspace_id, doc_id, card_id, type, at, snapshot, actor_ids, changes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        this.workspaceId,
        this.docId,
        cardId,
        type,
        new Date(at),
        JSON.stringify(snapshot),
        actorIds,
        JSON.stringify(changes),
      ]
    );
  }
}

/** Queues messages, but only the ones that are switched on right now. */
class Outbox {
  private constructor(
    private readonly tx: Queryable,
    private readonly workspaceId: string,
    private readonly docId: string,
    private readonly toPeople: boolean,
    private readonly toChannel: boolean
  ) {}

  static async open(
    tx: Queryable,
    workspaceId: string,
    docId: string,
    silent: boolean
  ) {
    const { rows } = await tx.query(
      `SELECT enabled, dm_task_updates_enabled, updates_channel_id
       FROM slack_settings WHERE workspace_id = $1`,
      [workspaceId]
    );
    const on = !silent && rows[0]?.enabled === true;
    return new Outbox(
      tx,
      workspaceId,
      docId,
      on && rows[0]!.dm_task_updates_enabled,
      on && Boolean(rows[0]!.updates_channel_id)
    );
  }

  async add(
    kind: ChangeKind,
    cardId: string,
    before: OutboxCard | null,
    after: OutboxCard | null
  ) {
    const people = this.toPeople
      ? new Set([...(before?.assigneeIds ?? []), ...(after?.assigneeIds ?? [])])
      : [];
    const targets = [...people].map(id => `user:${id}`);
    if (this.toChannel) targets.push('channel');
    for (const target of targets) {
      await this.tx.query(
        `INSERT INTO outbox (workspace_id, target, doc_id, card_id, kind, before, after)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          this.workspaceId,
          target,
          this.docId,
          cardId,
          kind,
          before && JSON.stringify(before),
          after && JSON.stringify(after),
        ]
      );
    }
  }
}
