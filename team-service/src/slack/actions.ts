import { createHmac, timingSafeEqual } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import type { AccessService } from '../access/service.js';
import {
  type AffineApi,
  AffineError,
  type DocAccess,
  type Member,
} from '../affine/api.js';
import type { Bot } from '../affine/bot.js';
import type { OnBehalf } from '../cards/behalf.js';
import type { CardService, Person } from '../cards/service.js';
import { type Config, servesWorkspace } from '../config.js';
import type { Database } from '../db/index.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';
import { RateLimit } from '../http/rate-limit.js';
import { errorInfo, type Logger } from '../log.js';
import { mayRead } from '../reports/cards.js';
import { readersOf } from '../tracker/store.js';
import { ACTIONS } from './blocks.js';
import type { SlackService } from './service.js';
import { escapeSlack } from './text.js';

const MAX_AGE_S = 5 * 60;
const MAX_BODY = 512 * 1024;
const EDIT_ROLES = new Set(['Owner', 'Manager', 'Editor']);

/** A role of their own wins over the one every member has. */
export function mayEdit(
  { defaultRole, grants }: DocAccess,
  member: Pick<Member, 'id' | 'role'>
) {
  if (member.role === 'Owner') return true;
  const own = grants.find(({ userId }) => userId === member.id);
  if (own) return EDIT_ROLES.has(own.role);
  return member.role !== 'External' && EDIT_ROLES.has(defaultRole);
}

/** Whether Slack sent this, and just now. See "Verifying requests from Slack". */
export function isFromSlack(
  secret: string,
  headers: Record<string, unknown>,
  body: string,
  now = Date.now()
) {
  const time = headers['x-slack-request-timestamp'];
  const signature = headers['x-slack-signature'];
  if (typeof time !== 'string' || !/^\d{1,12}$/.test(time)) return false;
  if (typeof signature !== 'string') return false;
  if (Math.abs(now / 1000 - Number(time)) > MAX_AGE_S) return false;
  const expected = Buffer.from(
    `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}`
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface Press {
  slackUserId: string;
  workspaceId: string;
  action: string;
  value: string;
  responseUrl: string;
}

/** What was pressed, or nothing when it is not one of our buttons. */
export function readPress(body: string): Press | undefined {
  try {
    const payload = JSON.parse(new URLSearchParams(body).get('payload') ?? '');
    const action = payload.actions?.[0];
    const value = action?.selected_option?.value ?? action?.value;
    const workspaceId = String(action?.block_id ?? '').split('/')[0]!;
    if (
      payload.type !== 'block_actions' ||
      !Object.values<string>(ACTIONS).includes(action?.action_id) ||
      typeof value !== 'string' ||
      typeof payload.user?.id !== 'string' ||
      typeof payload.response_url !== 'string' ||
      !workspaceId
    )
      return undefined;
    return {
      slackUserId: payload.user.id,
      workspaceId,
      action: action.action_id,
      value,
      responseUrl: payload.response_url,
    };
  } catch {
    return undefined;
  }
}

interface SlackActionsDeps {
  config: Config;
  db: Database;
  api: AffineApi;
  bot: Bot;
  access: AccessService;
  slack: SlackService;
  cards: CardService;
  behalf: OnBehalf;
  log: Logger;
}

/**
 * Buttons in Slack. There is no AFFiNE session of the person here: the bot makes
 * the change for them. So everything AFFiNE would check for a session is checked
 * here, at the moment of the press and not when the message was sent.
 */
export class SlackActions {
  private readonly limit = new RateLimit(30);

  constructor(private readonly deps: SlackActionsDeps) {}

  /** Does it and tells the person, in a note only they see. */
  async handle(press: Press) {
    const { log } = this.deps;
    let text: string;
    try {
      this.limit.hit(press.slackUserId);
      text = await this.act(press);
    } catch (error) {
      if (error instanceof ApiError) text = escapeSlack(error.message, 300);
      else {
        log.warn(errorInfo(error), 'a Slack button failed');
        text = 'That did not work. Try again, or open the card in AFFiNE.';
      }
    }
    await this.answer(press.responseUrl, text).catch(error =>
      log.warn(errorInfo(error), 'Slack did not take the answer to a button')
    );
  }

  private async act({ workspaceId, slackUserId, action, value }: Press) {
    const { config, cards, db } = this.deps;
    if (!servesWorkspace(config, workspaceId)) throw notFound();
    const member = await this.member(workspaceId, slackUserId);
    if (action === ACTIONS.done || action === ACTIONS.doneFromList) {
      const [docId, cardId, ...rest] = value.split('/');
      if (!docId || !cardId || rest.length) throw badRequest('Unknown task.');
      const result = await this.as(workspaceId, member, docId, person =>
        cards.markDone(person, docId, cardId)
      );
      const title = `*${escapeSlack(result.title) || 'Untitled task'}*`;
      const status = escapeSlack(result.status, 60);
      return result.changed
        ? `${title} is now in ${status}.`
        : `${title} is already in ${status}.`;
    }
    if (!/^[0-9a-f-]{36}$/.test(value)) throw badRequest('Unknown request.');
    const { rows } = await db.query(
      'SELECT doc_id FROM change_requests WHERE workspace_id = $1 AND id = $2',
      [workspaceId, value]
    );
    if (!rows[0]) throw notFound('This request does not exist any more.');
    const approve = action === ACTIONS.approve;
    const request = await this.as(workspaceId, member, rows[0].doc_id, person =>
      cards.decide(person, value, approve, null)
    );
    const what = `${escapeSlack(request.field, 40)} of *${escapeSlack(request.cardTitle)}*`;
    return approve
      ? `Approved: ${what} is now ${escapeSlack(request.to ?? 'empty', 60)}.`
      : `Rejected: ${what} stays ${escapeSlack(request.from ?? 'empty', 60)}.`;
  }

  /** The one member behind a Slack account. In doubt it is nobody. */
  private async member(workspaceId: string, slackUserId: string) {
    const { bot, slack, access } = this.deps;
    const members = await bot.members(workspaceId);
    const ids = await slack.memberIdsOf(workspaceId, slackUserId, members);
    const member = members.find(({ id }) => ids.length === 1 && id === ids[0]);
    if (!member) {
      throw forbidden(
        'Your Slack account is not linked to one AFFiNE account. Ask an admin to link it.'
      );
    }
    const subject = { userId: member.id, role: member.role };
    await access.require(workspaceId, subject, 'slack.personal');
    return member;
  }

  private async as<T>(
    workspaceId: string,
    member: Member,
    docId: string,
    run: (person: Person) => Promise<T>
  ): Promise<T> {
    const { api, bot, db, behalf } = this.deps;
    const { rows } = await db.query(
      "SELECT storage_id FROM docs WHERE workspace_id = $1 AND doc_id = $2 AND state = 'active'",
      [workspaceId, docId]
    );
    const gone = () => notFound('This board does not exist any more.');
    if (!rows[0]) throw gone();
    const storageId: string = rows[0].storage_id ?? docId;
    return bot
      .run(async auth => {
        const access = await api.docAccess(auth, workspaceId, docId);
        if (!mayRead(readersOf(access), member)) throw gone();
        if (!mayEdit(access, member))
          throw forbidden('You may read this board but not change it.');
        return run({
          workspaceId,
          userId: member.id,
          role: member.role,
          auth,
          members: () => bot.members(workspaceId),
          readable: async () => new Set([storageId]),
          wrote: (changed, at) => behalf.note(changed, at, member.id),
        });
      })
      .catch((error: unknown) => {
        if (error instanceof AffineError && error.denied) throw gone();
        throw error;
      });
  }

  private async answer(url: string, text: string) {
    const { protocol, hostname } = new URL(url);
    const own = new URL(this.deps.config.SLACK_API_URL);
    // Only to Slack, or to the stand-in for it that tests use.
    if (
      !(protocol === 'https:' && hostname === 'hooks.slack.com') &&
      !(own.hostname !== 'slack.com' && hostname === own.hostname)
    )
      throw new Error('unexpected answer address');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        response_type: 'ephemeral',
        replace_original: false,
        text,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`answer refused: ${response.status}`);
  }
}

/** Slack wants an answer within three seconds, so the work is done after it. */
export function registerSlackActions(
  app: FastifyInstance,
  config: Config,
  actions: Pick<SlackActions, 'handle'>
) {
  const perAddress = new RateLimit(600);
  const secret = config.SLACK_SIGNING_SECRET;
  app.register(async slack => {
    slack.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: MAX_BODY },
      (_request, body, done) => done(null, body)
    );
    slack.post(
      '/team-api/slack/interactions',
      { bodyLimit: MAX_BODY },
      async (request, reply) => {
        perAddress.hit(request.ip);
        if (!secret) throw notFound();
        const body = typeof request.body === 'string' ? request.body : '';
        if (!isFromSlack(secret, request.headers, body))
          throw new ApiError(401, 'BAD_SIGNATURE', 'This is not from Slack.');
        const press = readPress(body);
        if (press) void actions.handle(press);
        return reply.code(200).send();
      }
    );
  });
}
