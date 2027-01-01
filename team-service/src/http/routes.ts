import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { AccessService } from '../access/service.js';
import { audit } from '../access/service.js';
import type { ViewOnly } from '../access/view-only.js';
import { isNameId, nameKey } from '../assignees/names.js';
import type { AssigneeNames } from '../assignees/service.js';
import type { CardService, Person } from '../cards/service.js';
import type { Config } from '../config.js';
import { type Database, ensureWorkspace } from '../db/index.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';
import { MAX_DAYS, type McpTokens } from '../mcp/tokens.js';
import { loadCards, loadDocs, visibleTo } from '../reports/cards.js';
import { buildReport } from '../reports/metrics.js';
import { hash, product, screenKey, screenTitle } from '../screens/routes.js';
import type { ScreenService } from '../screens/service.js';
import { isTimezone } from '../slack/schedule.js';
import type { SlackService } from '../slack/service.js';
import type { TrackerStore } from '../tracker/store.js';
import type { Caller, Callers } from './caller.js';
import { affineProblem } from './caller.js';
import { parse } from './parse.js';
import { RateLimit } from './rate-limit.js';

export interface RouteDeps {
  config: Config;
  db: Database;
  callers: Callers;
  access: AccessService;
  viewOnly: ViewOnly;
  slack: SlackService;
  names: AssigneeNames;
  store: TrackerStore;
  cards: CardService;
  screens: ScreenService;
  tokens: McpTokens;
  isWatching: () => boolean;
}

const userId = z.string().regex(/^[\w-]{1,128}$/);
const userIds = z.array(userId).max(500);
const docId = z.string().regex(/^[\w-]{1,128}$/);
const flag = z.boolean().optional();
const boardName = z.string().trim().min(1).max(101);
const slackUserId = z
  .string()
  .regex(/^[UW][A-Z0-9]{6,20}$/, 'is not a Slack member id');

const MAX_PERIOD_DAYS = 400;

const Bodies = {
  slackSettings: z.strictObject({
    enabled: flag,
    botToken: z.string().max(400).nullish(),
    summaryChannelId: z.string().max(100).nullish(),
    updatesChannelId: z.string().max(100).nullish(),
    timezone: z.string().optional(),
    morningTime: z.string().optional(),
    eveningTime: z.string().optional(),
    morningEnabled: flag,
    eveningEnabled: flag,
    dmSummaryEnabled: flag,
    dmTaskUpdatesEnabled: flag,
    channelShows: z.enum(['high', 'all']).optional(),
    daysOff: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  }),
  slackPreference: z.strictObject({
    slackUserId: z
      .union([slackUserId, z.literal('').transform(() => null)])
      .nullish(),
    taskUpdates: flag,
    morningSummary: flag,
    eveningSummary: flag,
  }),
  slackSync: z.strictObject({ channel: z.string().max(100).nullish() }),
  slackLink: z.strictObject({ slackUserId: slackUserId.nullable() }),
  reportSettings: z.strictObject({
    doneStatuses: z
      .array(z.string().trim().min(1).max(100))
      .min(1)
      .max(50)
      .nullish(),
    timezone: z.string().nullish(),
  }),
  assigneeName: z.strictObject({ name: boardName, userId: userId.nullable() }),
  policy: z.strictObject({
    allowedRoles: z.array(z.string().max(50)).max(20),
    allowedUserIds: userIds,
    deniedUserIds: userIds,
  }),
  people: z.strictObject({ userIds }),
  viewOnly: z.strictObject({
    docIds: z.array(docId).min(1).max(200).optional(),
    after: docId.nullish(),
  }),
  comment: z.strictObject({
    body: z.string().trim().min(1).max(5000),
    mentions: z.array(userId).max(50).optional(),
  }),
  changeRequest: z.strictObject({
    columnId: z.string().min(1).max(200),
    value: z.unknown(),
    reason: z.string().trim().max(500).nullish(),
  }),
  decision: z.strictObject({
    approve: z.boolean(),
    reason: z.string().trim().max(500).nullish(),
  }),
  protectedFields: z.strictObject({
    dueDate: z.boolean(),
    names: z.array(boardName).max(50),
  }),
  keepScreens: z.strictObject({ images: z.array(hash).min(1).max(100) }),
  renameScreen: z.strictObject({
    product,
    key: screenKey,
    title: screenTitle.nullable(),
  }),
  mcpToken: z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(value => !/\p{Cc}/u.test(value), 'must be a single line'),
    scope: z.enum(['read', 'read_write']).default('read'),
    expiresInDays: z.number().int().min(1).max(MAX_DAYS).default(90),
  }),
};

const time = z.string().max(40).pipe(z.coerce.date());
const ReportParams = z.strictObject({
  from: time,
  to: time,
  /** A member, or `name:<text>` for a name without a member. */
  assigneeId: z
    .union([userId, z.string().regex(/^name:.{1,101}$/u)])
    .optional(),
  docId: docId.optional(),
});

const NameParams = z.strictObject({ name: boardName });
const ActivityParams = z.strictObject({
  before: z.string().max(200).optional(),
});
const UndoParams = z.strictObject({ after: docId.optional() });

export function registerRoutes(app: FastifyInstance, deps: RouteDeps) {
  const {
    config,
    db,
    callers,
    access,
    viewOnly,
    slack,
    store,
    cards,
    screens,
    tokens,
    names,
  } = deps;
  const perAddress = new RateLimit(1200);
  const perPerson = new RateLimit(240);
  // One look at the list of screens shows many pictures.
  const pictures = new RateLimit(6000);
  // Actions that call Slack or open AFFiNE sessions.
  const costly = new RateLimit(10);

  type Handler = (
    caller: Caller,
    request: FastifyRequest,
    reply: FastifyReply
  ) => Promise<unknown>;

  /** Every route goes through here: nobody gets further without a check. */
  const route = (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    handler: Handler,
    limits = { address: perAddress, person: perPerson }
  ) =>
    app.route({
      method,
      url: `/team-api/v1/workspaces/:workspaceId${path}`,
      handler: async (request, reply) => {
        limits.address.hit(request.ip);
        if (method !== 'GET') assertSameOrigin(request, config.PUBLIC_URL);
        const { workspaceId } = request.params as { workspaceId: string };
        const caller = await callers.identify(request, reply, workspaceId);
        limits.person.hit(caller.userId);
        reply.header('cache-control', 'no-store');
        return handler(caller, request, reply);
      },
    });

  const need = (caller: Caller, key: string) =>
    access.require(caller.workspaceId, caller, key);
  const param = (request: FastifyRequest, name: string) =>
    (request.params as Record<string, string>)[name]!;

  const assertMembers = async (caller: Caller, ids: string[]) => {
    const members = await callers.members(caller);
    const unknown = ids.filter(id => !members.some(member => member.id === id));
    if (unknown.length) {
      throw badRequest(
        `Not a member of this workspace: ${unknown.slice(0, 5).join(', ')}`
      );
    }
    return members;
  };

  /**
   * People who left may stay on a list, new ones have to be members. Staying
   * gives them nothing: AFFiNE refuses whoever is not a member before any list
   * is looked at. If they come back, their entry counts again.
   */
  const assertNewMembers = (caller: Caller, ids: string[], before: string[]) =>
    assertMembers(
      caller,
      ids.filter(id => !before.includes(id))
    );

  const person = (caller: Caller): Person => ({
    workspaceId: caller.workspaceId,
    userId: caller.userId,
    role: caller.role,
    auth: caller.auth,
    members: () => callers.members(caller),
    readable: () => callers.readableDocs(caller),
  });

  // Me ----------------------------------------------------------------------

  route('GET', '/me', async caller => {
    const {
      isServiceAdmin,
      tasksOnly,
      access: allowed,
    } = await access.summary(caller.workspaceId, caller);
    const [protectedFields, requestsToDecide] = await Promise.all([
      cards.settings(caller.workspaceId),
      // Only a number in the menu. The rest of the answer is worth more.
      cards.requestsToDecide(person(caller)).catch(() => 0),
    ]);
    return {
      userId: caller.userId,
      name: caller.name,
      isOwner: caller.role === 'Owner',
      isServiceAdmin,
      tasksOnly,
      access: allowed,
      protectedFields,
      requestsToDecide,
    };
  });

  route('GET', '/status', async caller => {
    await access.requireServiceAdmin(caller.workspaceId, caller);
    const { rows } = await db.query(
      `SELECT tracked_since, last_synced_at,
         (SELECT count(*) FROM docs d WHERE d.workspace_id = w.workspace_id AND is_board AND state = 'active') AS boards
       FROM workspaces w WHERE workspace_id = $1`,
      [caller.workspaceId]
    );
    return {
      watching: deps.isWatching(),
      trackedSince: rows[0]?.tracked_since?.toISOString() ?? null,
      lastSyncedAt: rows[0]?.last_synced_at?.toISOString() ?? null,
      boardDocs: rows[0]?.boards ?? 0,
    };
  });

  // Slack -------------------------------------------------------------------

  route('GET', '/slack/settings', async caller => {
    await need(caller, 'slack.configure');
    return slack.settings(caller.workspaceId);
  });

  route('PATCH', '/slack/settings', async (caller, request) => {
    await need(caller, 'slack.configure');
    const input = parse(Bodies.slackSettings, request.body);
    if (input.botToken || input.summaryChannelId || input.updatesChannelId)
      costly.hit(caller.userId);
    return slack.updateSettings(caller.workspaceId, caller.userId, input);
  });

  route('POST', '/slack/test-message', async caller => {
    await need(caller, 'slack.configure');
    costly.hit(caller.userId);
    await slack.sendTest(caller.workspaceId);
    return { sent: true };
  });

  route('GET', '/slack/members', async caller => {
    await need(caller, 'slack.viewPeople');
    return slack.members(caller.workspaceId, await callers.members(caller));
  });

  route('POST', '/slack/members/sync', async (caller, request) => {
    await need(caller, 'slack.viewPeople');
    // Reading another channel than the saved one is a setting, not a view.
    const { channel } = parse(Bodies.slackSync, request.body);
    if (channel) await need(caller, 'slack.configure');
    costly.hit(caller.userId);
    await slack.syncMembers(
      caller.workspaceId,
      caller.userId,
      channel ?? undefined
    );
    return slack.members(caller.workspaceId, await callers.members(caller));
  });

  route('PUT', '/slack/links/:userId', async (caller, request) => {
    await need(caller, 'slack.configure');
    const target = param(request, 'userId');
    const body = parse(Bodies.slackLink, request.body);
    // A link of somebody who left can still be removed.
    if (body.slackUserId !== null) await assertMembers(caller, [target]);
    await slack.link(
      caller.workspaceId,
      caller.userId,
      target,
      body.slackUserId
    );
    return { userId: target, slackUserId: body.slackUserId };
  });

  route('GET', '/slack/preference', async caller => {
    await need(caller, 'slack.personal');
    return slack.preference(caller.workspaceId, caller.userId);
  });

  route('PATCH', '/slack/preference', async (caller, request) => {
    await need(caller, 'slack.personal');
    const input = parse(Bodies.slackPreference, request.body);
    return slack.updatePreference(
      caller.workspaceId,
      { id: caller.userId, email: caller.email },
      input
    );
  });

  // Reports -----------------------------------------------------------------

  const reportSettings = async (workspaceId: string) => {
    const { rows } = await db.query(
      'SELECT done_statuses, timezone FROM workspaces WHERE workspace_id = $1',
      [workspaceId]
    );
    return {
      doneStatuses: (rows[0]?.done_statuses ?? [
        'Done',
        'Completed',
        'Closed',
      ]) as string[],
      timezone: (rows[0]?.timezone ?? 'Asia/Kolkata') as string,
    };
  };

  route('GET', '/reports/tasks', async (caller, request) => {
    const input = parse(ReportParams, request.query);
    const [from, to] = [input.from.getTime(), input.to.getTime()];
    if (from >= to) throw badRequest('from must be before to.');
    if (to - from > MAX_PERIOD_DAYS * 86_400_000) {
      throw badRequest(`The period may be ${MAX_PERIOD_DAYS} days at most.`);
    }
    const team = await access.can(
      caller.workspaceId,
      caller,
      'dashboard.viewTeam'
    );
    if (!team) {
      await need(caller, 'dashboard.viewOwn');
      if (input.assigneeId && input.assigneeId !== caller.userId) {
        throw forbidden('You can only see your own figures.');
      }
    }
    const [readable, members, docs, settings, { rows }] = await Promise.all([
      callers.readableDocs(caller),
      callers.members(caller),
      loadDocs(db, caller.workspaceId),
      reportSettings(caller.workspaceId),
      db.query('SELECT tracked_since FROM workspaces WHERE workspace_id = $1', [
        caller.workspaceId,
      ]),
    ]);
    const visible = visibleTo(docs, readable, {
      id: caller.userId,
      role: caller.role,
    }).filter(doc => !input.docId || doc.docId === input.docId);
    const resolver = await names.resolver(caller.workspaceId, members);
    const cards = resolver.cards(
      await loadCards(
        db,
        caller.workspaceId,
        visible.map(doc => doc.docId)
      )
    );
    const report = buildReport(cards, {
      from,
      to,
      zone: settings.timezone,
      now: Date.now(),
      personId: team
        ? input.assigneeId && resolver.person(input.assigneeId)
        : caller.userId,
    });
    const nameOf = (id: string) =>
      resolver.label(id) ??
      members.find(member => member.id === id)?.name ??
      'Former member';
    return {
      scope: team ? 'team' : 'own',
      trackedSince: rows[0]?.tracked_since?.toISOString() ?? null,
      ...report,
      closedCards: report.closedCards.map(card => ({
        ...card,
        assigneeNames: card.assigneeIds.map(nameOf),
      })),
      people: report.people.map(person => {
        const member = members.find(({ id }) => id === person.userId);
        const { userId, ...figures } = person;
        return {
          userId,
          name: nameOf(userId),
          avatarUrl: member?.avatarUrl ?? null,
          // `false`: a name on a board that no member is matched with.
          matched: !isNameId(userId),
          ...figures,
        };
      }),
    };
  });

  route('GET', '/reports/settings', async caller => {
    if (!(await access.can(caller.workspaceId, caller, 'dashboard.viewTeam'))) {
      await need(caller, 'dashboard.viewOwn');
    }
    return reportSettings(caller.workspaceId);
  });

  route('PATCH', '/reports/settings', async (caller, request) => {
    await need(caller, 'dashboard.configure');
    const { doneStatuses, timezone } = parse(
      Bodies.reportSettings,
      request.body
    );
    if (timezone && !isTimezone(timezone))
      throw badRequest('This is not a known time zone.');
    await ensureWorkspace(db, caller.workspaceId);
    if (timezone) {
      await db.query(
        'UPDATE workspaces SET timezone = $2 WHERE workspace_id = $1',
        [caller.workspaceId, timezone]
      );
      // A new time zone moves the summaries. Do not send one that is past.
      await db.query(
        'UPDATE slack_settings SET schedule_changed_at = now() WHERE workspace_id = $1',
        [caller.workspaceId]
      );
    }
    if (doneStatuses)
      await store.setDoneStatuses(caller.workspaceId, [
        ...new Set(doneStatuses),
      ]);
    await audit(db, caller.workspaceId, caller.userId, 'reports.settings', {
      doneStatuses,
      timezone,
    });
    return reportSettings(caller.workspaceId);
  });

  // Access ------------------------------------------------------------------

  const admin = (caller: Caller) =>
    access.requireServiceAdmin(caller.workspaceId, caller);

  route('GET', '/access', async caller => {
    await admin(caller);
    return access.list(caller.workspaceId);
  });

  route('PUT', '/access/:key', async (caller, request) => {
    await admin(caller);
    const policy = parse(Bodies.policy, request.body);
    const members = await callers.members(caller);
    const owner = members.find(({ role }) => role === 'Owner');
    if (owner && policy.deniedUserIds.includes(owner.id)) {
      throw badRequest('The workspace owner cannot be denied.');
    }
    const before = (await access.list(caller.workspaceId))
      .flatMap(({ actions }) => actions)
      .find(({ key }) => key === param(request, 'key'));
    await assertNewMembers(
      caller,
      [...policy.allowedUserIds, ...policy.deniedUserIds],
      [...(before?.allowedUserIds ?? []), ...(before?.deniedUserIds ?? [])]
    );
    return access.setPolicy(
      caller.workspaceId,
      caller.userId,
      param(request, 'key'),
      policy
    );
  });

  route('DELETE', '/access/:key', async (caller, request) => {
    await admin(caller);
    return access.resetPolicy(
      caller.workspaceId,
      caller.userId,
      param(request, 'key')
    );
  });

  route('GET', '/admins', async caller => {
    await admin(caller);
    return {
      userIds: await access.people(caller.workspaceId, 'service_admins'),
    };
  });

  route('PUT', '/admins', async (caller, request) => {
    if (caller.role !== 'Owner') {
      throw forbidden('Only the workspace owner may choose service admins.');
    }
    const body = parse(Bodies.people, request.body);
    await assertNewMembers(
      caller,
      body.userIds,
      await access.people(caller.workspaceId, 'service_admins')
    );
    const ids = body.userIds.filter(id => id !== caller.userId);
    return {
      userIds: await access.setPeople(
        caller.workspaceId,
        caller.userId,
        'service_admins',
        ids
      ),
    };
  });

  route('GET', '/tasks-only', async caller => {
    await admin(caller);
    return {
      userIds: await access.people(caller.workspaceId, 'tasks_only_people'),
    };
  });

  route('PUT', '/tasks-only', async (caller, request) => {
    await admin(caller);
    const body = parse(Bodies.people, request.body);
    const members = await assertNewMembers(
      caller,
      body.userIds,
      await access.people(caller.workspaceId, 'tasks_only_people')
    );
    if (
      members.some(
        ({ id, role }) => role === 'Owner' && body.userIds.includes(id)
      )
    ) {
      throw badRequest('The workspace owner cannot be limited to tasks.');
    }
    return {
      userIds: await access.setPeople(
        caller.workspaceId,
        caller.userId,
        'tasks_only_people',
        body.userIds
      ),
    };
  });

  // Cards --------------------------------------------------------------------

  const cardRoute = (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    handler: (who: Person, request: FastifyRequest) => Promise<unknown>
  ) =>
    route(method, path, (caller, request) =>
      handler(person(caller), request).catch(throwAffineProblem)
    );
  const cardOf = (request: FastifyRequest) =>
    [param(request, 'docId'), param(request, 'cardId')].map(id => {
      if (!docId.safeParse(id).success)
        throw notFound('There is no such task.');
      return id;
    }) as [string, string];
  const uuid = (request: FastifyRequest) => {
    const id = param(request, 'id');
    if (!z.uuid().safeParse(id).success) throw notFound();
    return id;
  };

  cardRoute('GET', '/cards/:docId/:cardId/activity', async (who, request) => {
    const { before } = parse(ActivityParams, request.query);
    return cards.activity(who, ...cardOf(request), before);
  });

  cardRoute('POST', '/cards/:docId/:cardId/comments', async (who, request) => {
    const { body, mentions } = parse(Bodies.comment, request.body);
    return cards.addComment(who, ...cardOf(request), body, mentions);
  });

  cardRoute('PATCH', '/comments/:id', async (who, request) => {
    const { body, mentions } = parse(Bodies.comment, request.body);
    return cards.editComment(who, uuid(request), body, mentions);
  });

  cardRoute('DELETE', '/comments/:id', async (who, request) =>
    cards.deleteComment(who, uuid(request))
  );

  cardRoute('POST', '/cards/:docId/:cardId/requests', async (who, request) => {
    const { columnId, value, reason } = parse(
      Bodies.changeRequest,
      request.body
    );
    return cards.addRequest(
      who,
      ...cardOf(request),
      columnId,
      value ?? null,
      reason || null
    );
  });

  cardRoute('GET', '/requests', async who => cards.requests(who));

  cardRoute('POST', '/requests/:id/decision', async (who, request) => {
    const { approve, reason } = parse(Bodies.decision, request.body);
    return cards.decide(who, uuid(request), approve, reason || null);
  });

  cardRoute('DELETE', '/requests/:id', async (who, request) =>
    cards.cancel(who, uuid(request))
  );

  route('GET', '/protected-fields', async caller => {
    await admin(caller);
    return cards.protectedFields(caller.workspaceId);
  });

  route('PUT', '/protected-fields', async (caller, request) => {
    await admin(caller);
    return cards.setProtectedFields(
      caller.workspaceId,
      caller.userId,
      parse(Bodies.protectedFields, request.body)
    );
  });

  // Screens ------------------------------------------------------------------

  /**
   * The pictures are the same for the whole service, so only workspaces that
   * whoever runs the server has named may see them.
   */
  const assertScreens = (caller: Caller) => {
    if (!config.AFFINE_WORKSPACE_IDS.includes(caller.workspaceId))
      throw notFound('Screens are not available in this workspace.');
  };

  route('GET', '/screens', async caller => {
    assertScreens(caller);
    return {
      ...(await screens.list()),
      canRename: await access.isServiceAdmin(caller.workspaceId, caller),
    };
  });

  route(
    'GET',
    '/screens/images/:hash',
    async (caller, request, reply) => {
      assertScreens(caller);
      const { hash: id } = parse(z.object({ hash }), request.params);
      const data = await screens.image(id);
      // The address is the checksum, so the picture behind it never changes.
      return reply
        .header('cache-control', 'private, max-age=31536000, immutable')
        .type('image/png')
        .send(data);
    },
    { address: pictures, person: pictures }
  );

  route('POST', '/screens/keep', async (caller, request) => {
    assertScreens(caller);
    await screens.keep(parse(Bodies.keepScreens, request.body).images);
    return { kept: true };
  });

  route('PATCH', '/screens', async (caller, request) => {
    assertScreens(caller);
    await admin(caller);
    const body = parse(Bodies.renameScreen, request.body);
    await screens.rename(
      caller.workspaceId,
      caller.userId,
      body.product,
      body.key,
      body.title
    );
    return { renamed: true };
  });

  // Names on boards ----------------------------------------------------------

  /** Names from docs the caller cannot open are not shown. */
  const listNames = async (caller: Caller) => {
    const [members, readable, docs] = await Promise.all([
      callers.members(caller),
      callers.readableDocs(caller),
      loadDocs(db, caller.workspaceId),
    ]);
    const visible = visibleTo(docs, readable, {
      id: caller.userId,
      role: caller.role,
    }).filter(({ state }) => state === 'active');
    return names.list(
      caller.workspaceId,
      members,
      visible.map(doc => doc.docId)
    );
  };

  route('GET', '/assignee-names', async caller => {
    await admin(caller);
    return listNames(caller);
  });

  route('PUT', '/assignee-names', async (caller, request) => {
    await admin(caller);
    const body = parse(Bodies.assigneeName, request.body);
    if (!nameKey(body.name)) throw badRequest('This is not a name.');
    const before = await names.chosen(caller.workspaceId, body.name);
    if (body.userId !== null) {
      await assertNewMembers(caller, [body.userId], before ? [before] : []);
    }
    await names.choose(
      caller.workspaceId,
      caller.userId,
      body.name,
      body.userId
    );
    return listNames(caller);
  });

  route('DELETE', '/assignee-names', async (caller, request) => {
    await admin(caller);
    const { name } = parse(NameParams, request.query);
    await names.clear(caller.workspaceId, caller.userId, name);
    return listNames(caller);
  });

  // View-only (AFFiNE's own doc roles) --------------------------------------

  const owner = (caller: Caller) => {
    if (caller.role !== 'Owner') {
      throw forbidden(
        'AFFiNE lists all docs for the workspace owner only, so only the owner can do this.'
      );
    }
  };

  route('GET', '/view-only', async caller => {
    owner(caller);
    return viewOnly.people(caller.workspaceId);
  });

  route('GET', '/view-only/:userId', async (caller, request) => {
    owner(caller);
    return {
      docIds: await viewOnly.docIds(
        caller.workspaceId,
        param(request, 'userId')
      ),
    };
  });

  route('POST', '/view-only/:userId', async (caller, request) => {
    owner(caller);
    const { docIds, after } = parse(Bodies.viewOnly, request.body);
    const target = param(request, 'userId');
    if (target === caller.userId)
      throw badRequest('You cannot make yourself view-only.');
    await assertMembers(caller, [target]);
    costly.hit(caller.userId);
    return viewOnly
      .apply(caller, caller.workspaceId, target, {
        docIds,
        after: after ?? undefined,
      })
      .catch(throwAffineProblem);
  });

  route('DELETE', '/view-only/:userId', async (caller, request) => {
    owner(caller);
    const { after } = parse(UndoParams, request.query);
    costly.hit(caller.userId);
    return viewOnly
      .undo(caller, caller.workspaceId, param(request, 'userId'), { after })
      .catch(throwAffineProblem);
  });

  // MCP tokens --------------------------------------------------------------

  route('GET', '/mcp/tokens', async caller => {
    return tokens.list(caller.workspaceId, caller.userId);
  });

  route('POST', '/mcp/tokens', async (caller, request, reply) => {
    const input = parse(Bodies.mcpToken, request.body);
    await need(caller, 'mcp.read');
    if (input.scope === 'read_write') await need(caller, 'mcp.write');
    costly.hit(caller.userId);
    const token = await tokens.create(caller, input).catch(throwAffineProblem);
    return reply
      .code(201)
      .send({ ...token, url: `${config.PUBLIC_URL}/team-api/mcp` });
  });

  route('DELETE', '/mcp/tokens/:id', async (caller, request) => {
    const id = param(request, 'id');
    if (!z.uuid().safeParse(id).success)
      throw notFound('There is no such token.');
    return tokens.revoke(caller, id);
  });
}

function throwAffineProblem(error: unknown): never {
  throw affineProblem(error);
}

/**
 * Against forged requests from other sites. Browsers always send `Origin` with
 * these methods, pages cannot change it, and the extra header cannot be sent
 * from another site without a permission that this service never gives.
 */
function assertSameOrigin(request: FastifyRequest, publicOrigin: string) {
  if (
    request.headers.origin !== publicOrigin ||
    request.headers['x-team-api'] !== '1'
  ) {
    throw new ApiError(
      403,
      'CROSS_SITE',
      'This request did not come from the app.'
    );
  }
}
