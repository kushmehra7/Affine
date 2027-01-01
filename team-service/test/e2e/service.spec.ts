import { randomBytes } from 'node:crypto';

import { DateTime } from 'luxon';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { readBoards } from '../../src/board/read.js';
import { loadConfig } from '../../src/config.js';
import type { Database } from '../../src/db/index.js';
import { createService } from '../../src/service.js';
import {
  BOT_EMAIL,
  createWorkspace,
  gql,
  grantDocRole,
  invite,
  openClient,
  setDefaultRole,
  signIn,
  startProxy,
  until,
  type User,
} from '../helpers/affine.js';
import { createBoard, putCard, setCell, statusId } from '../helpers/board.js';
import { freshDatabase, TEST_DATABASE_URL } from '../helpers/db.js';
import { FAKE_TOKEN, startFakeSlack } from '../helpers/fake-slack.js';
import { createRealBoard } from '../helpers/real-board.js';

/** Against a real, unmodified AFFiNE server and a fake Slack. */
const PUBLIC = 'https://affine.example.test';
const DAY = 86_400_000;

let db: Database;
let slack: Awaited<ReturnType<typeof startFakeSlack>>;
let proxy: Awaited<ReturnType<typeof startProxy>>;
let service: ReturnType<typeof createService>;
let config: ReturnType<typeof loadConfig>;
let base: string;
let ws: string;
let owner: User, bot: User, asha: User, ravi: User;
let editor: Awaited<ReturnType<typeof openClient>>;

const api = async (
  user: User | null,
  method: string,
  path: string,
  body?: object,
  headers: Record<string, string> = {}
) => {
  const response = await fetch(`${base}/team-api/v1/workspaces/${ws}${path}`, {
    method,
    headers: {
      ...(user && { cookie: user.cookie }),
      ...(body && { 'content-type': 'application/json' }),
      ...(method !== 'GET' && { origin: PUBLIC, 'x-team-api': '1' }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};
const mcp = async (token: string, method: string, params: object = {}) => {
  const response = await fetch(`${base}/team-api/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: response.status, body: (await response.json()) as any };
};
const tool = async (token: string, name: string, args: object = {}) => {
  const { body } = await mcp(token, 'tools/call', { name, arguments: args });
  const { content, isError } = body.result;
  return isError ? { error: content[0].text } : JSON.parse(content[1].text);
};
const report = (user: User, query = '') => {
  const from = new Date(Date.now() - DAY).toISOString();
  const to = new Date(Date.now() + DAY).toISOString();
  return api(user, 'GET', `/reports/tasks?from=${from}&to=${to}${query}`);
};
const posts = (channel: string) =>
  slack.state.posts
    .filter(post => post.channel === channel)
    .map(({ text }) => text);
const known = (cardId: string, check: (row: any) => unknown = Boolean) =>
  until(`card ${cardId}`, async () => {
    const { rows } = await db.query('SELECT * FROM cards WHERE card_id = $1', [
      cardId,
    ]);
    return rows[0] && check(rows[0]) ? rows[0] : undefined;
  });

const startService = async () => {
  service = createService(config);
  base = (await service.start()).replace('0.0.0.0', '127.0.0.1');
};

beforeAll(async () => {
  [owner, bot, asha, ravi] = (await Promise.all(
    ['owner@example.test', BOT_EMAIL, 'm1@example.test', 'm2@example.test'].map(
      signIn
    )
  )) as [User, User, User, User];
  db = await freshDatabase();
  slack = await startFakeSlack([
    { id: 'U00000001', name: 'Asha K', email: asha.email, title: 'Designer' },
    { id: 'U00000002', name: 'Ravi S', email: ravi.email },
    { id: 'U00000009', name: 'Guest', email: 'guest@elsewhere.test' },
    { id: 'UBOT00001', name: 'Bot', email: '', is_bot: true },
  ]);
  proxy = await startProxy();
  ws = await createWorkspace(owner, [bot, asha, ravi]);
  editor = await openClient(owner, ws);
  await editor.push(
    'board1',
    Y.encodeStateAsUpdate(
      createBoard([
        {
          id: 'c-open',
          createdBy: asha.id,
          title: 'Write <!channel> brief',
          status: 'To do',
          assignees: [asha.id],
          due: Date.now() - 3 * DAY,
        },
        {
          id: 'c-old',
          title: 'Old news',
          status: 'Done',
          assignees: [asha.id],
        },
        {
          id: 'c-ravi',
          title: 'Call bank',
          status: 'To do',
          assignees: [ravi.id],
        },
      ])
    )
  );
  await editor.listPage('board1', 'Team board');
  // Only the owner and the bot may read this one.
  await editor.push(
    'board2',
    Y.encodeStateAsUpdate(
      createBoard([
        {
          id: 'c-secret',
          title: 'Salary review',
          status: 'To do',
          assignees: [asha.id],
        },
      ])
    )
  );
  await editor.listPage('board2', 'Private board');
  await setDefaultRole(owner, ws, 'board2', 'None');
  await grantDocRole(owner, ws, 'board2', bot.id, 'Reader');
  // And this one is closed to the bot as well.
  await editor.push(
    'board3',
    Y.encodeStateAsUpdate(
      createBoard([{ id: 'c-hidden', title: 'Never seen', status: 'To do' }])
    )
  );
  await setDefaultRole(owner, ws, 'board3', 'None');

  config = loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    DATABASE_URL: TEST_DATABASE_URL,
    AFFINE_URL: proxy.url,
    PUBLIC_URL: PUBLIC,
    AFFINE_BOT_EMAIL: bot.email,
    AFFINE_BOT_PASSWORD: process.env.TEST_AFFINE_PASSWORD ?? '',
    AFFINE_WORKSPACE_IDS: ws,
    TEAM_SERVICE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SLACK_API_URL: slack.url,
    SYNC_DEBOUNCE_MS: '100',
    SYNC_BOARD_INTERVAL_MS: '100',
    SYNC_OTHER_DOC_INTERVAL_MS: '100',
    SYNC_CATCHUP_MS: '4000',
    NOTIFY_GROUP_MS: '1500',
    NOTIFY_TICK_MS: '100',
    AUTH_CACHE_MS: '0',
  });
  await startService();
  // After other test files the bot may have to wait before it can sign in.
  await until(
    'first look at the boards',
    async () => {
      const { rows } = await db.query(
        'SELECT 1 FROM workspaces WHERE last_synced_at IS NOT NULL'
      );
      return rows.length;
    },
    100_000
  );
}, 130_000);

afterAll(async () => {
  editor?.close();
  await service?.stop();
  await proxy?.close();
  await slack?.close();
  await db?.close();
  if (ws)
    await gql(owner, 'mutation($id: String!) { deleteWorkspace(id: $id) }', {
      id: ws,
    });
});

describe('who is calling', () => {
  it('comes from the AFFiNE session only', async () => {
    expect(await api(owner, 'GET', '/me')).toMatchObject({
      status: 200,
      body: {
        userId: owner.id,
        name: owner.name,
        isOwner: true,
        isServiceAdmin: true,
        tasksOnly: false,
      },
    });
    const { body } = await api(ravi, 'GET', '/me');
    expect(body).toMatchObject({
      userId: ravi.id,
      isOwner: false,
      isServiceAdmin: false,
    });
    expect(body.access).toEqual([
      'slack.personal',
      'dashboard.viewOwn',
      'cards.comment',
      'mcp.read',
      'mcp.write',
    ]);
    expect((await api(null, 'GET', '/me')).status).toBe(401);
    const forged = {
      ...ravi,
      cookie: `affine_session=${randomBytes(16).toString('hex')}; affine_user_id=${owner.id}`,
    };
    expect((await api(forged, 'GET', '/me')).status).toBe(401);
    const mixed = {
      ...ravi,
      cookie: ravi.cookie.replace(
        /affine_user_id=[^;]+/,
        `affine_user_id=${owner.id}`
      ),
    };
    expect((await api(mixed, 'GET', '/me')).body.userId).not.toBe(owner.id);
  });

  it('is refused for other workspaces', async () => {
    const response = await fetch(`${base}/team-api/v1/workspaces/other/me`, {
      headers: { cookie: owner.cookie },
    });
    expect(response.status).toBe(404);
    const stranger = await signIn('m3@example.test');
    expect((await api(stranger, 'GET', '/me')).status).toBe(403);
  });

  it('must come from the app for changes', async () => {
    const change = (headers: Record<string, string>) =>
      api(owner, 'PUT', '/tasks-only', { userIds: [] }, headers).then(
        ({ status }) => status
      );
    expect(await change({ origin: 'https://evil.test' })).toBe(403);
    expect(await change({ 'x-team-api': '' })).toBe(403);
    expect(await change({})).toBe(200);
  });
});

describe('access', () => {
  it('keeps members away from settings', async () => {
    for (const [method, path, body] of [
      ['GET', '/slack/settings'],
      ['PATCH', '/slack/settings', { enabled: true }],
      ['POST', '/slack/test-message'],
      ['GET', '/slack/members'],
      ['GET', '/access'],
      [
        'PUT',
        '/access/dashboard.viewTeam',
        {
          allowedRoles: ['Collaborator'],
          allowedUserIds: [],
          deniedUserIds: [],
        },
      ],
      ['PATCH', '/reports/settings', { doneStatuses: ['x'] }],
      ['GET', '/admins'],
      ['PUT', '/admins', { userIds: [ravi.id] }],
      ['PUT', '/tasks-only', { userIds: [] }],
      ['POST', `/view-only/${asha.id}`, {}],
      ['GET', '/status'],
    ] as [string, string, object?][]) {
      expect([path, (await api(ravi, method, path, body)).status]).toEqual([
        path,
        403,
      ]);
    }
  });

  it('lets the owner name a second admin, who cannot name others', async () => {
    expect(
      (await api(owner, 'PUT', '/admins', { userIds: [ravi.id] })).body
    ).toEqual({ userIds: [ravi.id] });
    expect((await api(ravi, 'GET', '/me')).body).toMatchObject({
      isOwner: false,
      isServiceAdmin: true,
    });
    expect((await api(ravi, 'GET', '/slack/settings')).status).toBe(200);
    expect(
      (await api(ravi, 'PUT', '/admins', { userIds: [asha.id] })).status
    ).toBe(403);
    expect(
      (await api(owner, 'PUT', '/admins', { userIds: ['nobody'] })).status
    ).toBe(400);

    // Two admins run everything here while the owner does nothing.
    const two = { userIds: [ravi.id, asha.id] };
    expect((await api(owner, 'PUT', '/admins', two)).body.userIds).toHaveLength(
      2
    );
    for (const admin of [ravi, asha]) {
      const results = [
        await api(admin, 'PATCH', '/slack/settings', { channelShows: 'high' }),
        await api(admin, 'PATCH', '/reports/settings', {
          timezone: 'Asia/Kolkata',
        }),
        await api(admin, 'PUT', '/tasks-only', { userIds: [] }),
        await api(admin, 'GET', '/assignee-names'),
        await api(admin, 'GET', '/access'),
        await report(admin),
      ];
      expect(results.map(({ status }) => status)).toEqual([
        200, 200, 200, 200, 200, 200,
      ]);
      expect(results.at(-1)!.body.scope).toBe('team');
      expect((await api(admin, 'PUT', '/admins', two)).status).toBe(403);
      expect(
        (await api(admin, 'POST', `/view-only/${bot.id}`, {})).status
      ).toBe(403);
    }

    // Denied wins, also over service admins.
    const policy = {
      allowedRoles: ['Owner'],
      allowedUserIds: [],
      deniedUserIds: [ravi.id],
    };
    expect(
      (await api(ravi, 'PUT', '/access/slack.configure', policy)).body
    ).toMatchObject({ isDefault: false });
    expect((await api(ravi, 'GET', '/slack/settings')).status).toBe(403);
    expect(
      (
        await api(ravi, 'PUT', '/access/slack.configure', {
          ...policy,
          deniedUserIds: [owner.id],
        })
      ).status
    ).toBe(400);
    expect(
      (await api(owner, 'DELETE', '/access/slack.configure')).body
    ).toMatchObject({ isDefault: true });
    expect((await api(owner, 'PUT', '/admins', { userIds: [] })).body).toEqual({
      userIds: [],
    });
    expect((await api(ravi, 'GET', '/slack/settings')).status).toBe(403);
  });

  it('keeps a list of people who only work on tasks', async () => {
    await api(owner, 'PUT', '/tasks-only', { userIds: [asha.id] });
    expect((await api(asha, 'GET', '/me')).body.tasksOnly).toBe(true);
    expect((await api(ravi, 'GET', '/me')).body.tasksOnly).toBe(false);
    expect(
      (await api(owner, 'PUT', '/tasks-only', { userIds: [owner.id] })).status
    ).toBe(400);
    await api(owner, 'PUT', '/tasks-only', { userIds: [] });
  });
});

describe('people who left the workspace', () => {
  const leave = (user: User) =>
    gql(
      owner,
      'mutation($w: String!, $u: String!) { revokeMember(workspaceId: $w, userId: $u) }',
      { w: ws, u: user.id }
    );

  it('have no rights, do not block the lists, and get their place back', async () => {
    const mcpToken = (await api(ravi, 'POST', '/mcp/tokens', { name: 'Left' }))
      .body;
    await api(owner, 'PUT', '/admins', { userIds: [ravi.id] });
    await api(owner, 'PUT', '/tasks-only', { userIds: [ravi.id] });
    await leave(ravi);

    // Listed, but AFFiNE no longer knows them here: no rights at all.
    for (const path of ['/me', '/slack/settings', '/access', '/admins']) {
      expect([path, (await api(ravi, 'GET', path)).status]).toEqual([
        path,
        403,
      ]);
    }
    expect(
      (await api(ravi, 'PUT', '/tasks-only', { userIds: [] })).status
    ).toBe(403);
    expect((await mcp(mcpToken.token, 'tools/list')).status).toBe(403);

    for (const path of ['/admins', '/tasks-only']) {
      const both = { userIds: [ravi.id, asha.id] };
      expect(await api(owner, 'PUT', path, both)).toEqual({
        status: 200,
        body: both,
      });
      // Somebody new still has to be a member.
      const stranger = { userIds: [ravi.id, 'nobody'] };
      expect((await api(owner, 'PUT', path, stranger)).status).toBe(400);
      await api(owner, 'PUT', path, { userIds: [asha.id] });
      expect((await api(owner, 'PUT', path, both)).status).toBe(400);
    }
    await api(owner, 'PUT', '/admins', { userIds: [] });
    await api(owner, 'PUT', '/tasks-only', { userIds: [] });

    // Taken off the list while away: an ordinary member after coming back.
    await invite(owner, ws, [ravi]);
    expect((await api(ravi, 'GET', '/me')).body).toMatchObject({
      isServiceAdmin: false,
      tasksOnly: false,
    });

    // Left on the list: the old place counts again from the first moment.
    await api(owner, 'PUT', '/admins', { userIds: [ravi.id] });
    await leave(ravi);
    expect((await api(ravi, 'GET', '/me')).status).toBe(403);
    await invite(owner, ws, [ravi]);
    expect((await api(ravi, 'GET', '/me')).body.isServiceAdmin).toBe(true);

    await api(owner, 'PUT', '/admins', { userIds: [] });
    await api(ravi, 'DELETE', `/mcp/tokens/${mcpToken.id}`);
  });
});

describe('Slack', () => {
  it('is set up by the owner', async () => {
    await Promise.all(
      ['c-open', 'c-old', 'c-ravi', 'c-secret'].map(id => known(id))
    );
    const { status, body } = await api(owner, 'PATCH', '/slack/settings', {
      enabled: true,
      botToken: FAKE_TOKEN,
      summaryChannelId: 'team-tasks',
      updatesChannelId: '#task-updates',
    });
    expect({ status, body }).toMatchObject({
      status: 200,
      body: {
        enabled: true,
        hasBotToken: true,
        summaryChannelId: 'C0SUMMARY1',
        timezone: 'Asia/Kolkata',
        morningTime: '09:00',
        eveningTime: '18:00',
      },
    });
    expect(JSON.stringify(body)).not.toContain('xoxb');
    expect((await api(owner, 'POST', '/slack/test-message')).body).toEqual({
      sent: true,
    });
    expect(posts('C0SUMMARY1')).toHaveLength(1);
    slack.state.posts.length = 0;
  });

  it('shows the people of the channel next to the members', async () => {
    const { body } = await api(owner, 'POST', '/slack/members/sync', {});
    expect(
      body.map((person: any) => [
        person.name,
        person.title,
        person.affineUserId,
      ])
    ).toEqual([
      ['Asha K', 'Designer', asha.id],
      ['Guest', null, null],
      ['Ravi S', null, ravi.id],
    ]);
  });

  it('tells assignees about a change once, and nobody about private docs', async () => {
    await editor.change('board1', doc => {
      setCell(doc, 'c-open', 'status', statusId('In progress'));
    });
    await known('c-open', row => row.status === 'In progress');
    await editor.change('board1', doc =>
      setCell(doc, 'c-open', 'priority', 'priority-high')
    );
    await editor.change('board2', doc =>
      setCell(doc, 'c-secret', 'status', statusId('Done'))
    );
    await known('c-secret', row => row.done);
    await until(
      'messages',
      () => posts('U00000001').length && posts('C0UPDATES1').length
    );
    await until('queue to be empty', async () => {
      const { rows } = await db.query(
        "SELECT 1 FROM outbox WHERE state IN ('pending', 'sending')"
      );
      return !rows.length;
    });
    expect(posts('U00000001')).toHaveLength(1);
    expect(posts('U00000001')[0]).toContain('Write &lt;!channel&gt; brief');
    expect(posts('U00000001')[0]).toContain(
      'To do → In progress, Priority: none → High'
    );
    expect(posts('U00000002')).toEqual([]);
    expect(JSON.stringify(slack.state.posts)).not.toMatch(/Salary|Never seen/);
  });

  it('sends a summary once, also after a restart', async () => {
    slack.state.posts.length = 0;
    const time = DateTime.now()
      .setZone('Asia/Kolkata')
      .minus({ minutes: 1 })
      .toFormat('HH:mm');
    await api(owner, 'PATCH', '/slack/settings', {
      morningTime: time,
      eveningEnabled: false,
    });
    // The slot is in the past on purpose, so act as if it had been set before.
    await db.query(
      "UPDATE slack_settings SET schedule_changed_at = now() - interval '1 day'"
    );
    await until('summary', () => posts('C0SUMMARY1').length);
    await until(
      'personal summaries',
      () => posts('U00000001').length && posts('U00000002').length
    );
    await service.stop();
    await startService();
    await until(
      'watching',
      async () => (await api(owner, 'GET', '/status')).body.watching
    );
    await new Promise(resolve => setTimeout(resolve, 2500));
    expect(posts('C0SUMMARY1')).toHaveLength(1);
    expect(posts('U00000001')).toHaveLength(1);
    expect(posts('U00000002')).toHaveLength(1);
    expect(posts('C0UPDATES1')).toHaveLength(0);
    expect(posts('C0SUMMARY1')[0]).toContain('2 open · 1 overdue');
    expect(posts('U00000002')[0]).toContain('Call bank');
    expect(posts('U00000002')[0]).not.toContain('brief');
    expect(JSON.stringify(slack.state.posts)).not.toMatch(/Salary|Never seen/);
    await api(owner, 'PATCH', '/slack/settings', { morningEnabled: false });
  });
});

describe('dashboards', () => {
  it('count closed cards and give credit at closing time', async () => {
    await editor.change('board1', doc => {
      setCell(doc, 'c-ravi', 'status', statusId('Done'));
      putCard(doc, { id: 'c-new', title: 'New task', status: 'To do' });
    });
    await known('c-ravi', row => row.done);
    await editor.change('board1', doc =>
      setCell(doc, 'c-ravi', 'assignee', [asha.id])
    );
    await known('c-ravi', row => row.assignee_ids[0] === asha.id);
    const { body } = await report(owner);
    expect(body).toMatchObject({
      scope: 'team',
      // c-secret counts for the owner, who can open it.
      totals: { open: 2, closed: 2, created: 1, overdue: 1, unassigned: 1 },
    });
    expect(
      body.closedCards.find((card: any) => card.cardId === 'c-ravi').assigneeIds
    ).toEqual([ravi.id]);
    expect(body.closedCards.some((card: any) => card.cardId === 'c-old')).toBe(
      false
    );
    expect(
      body.people.find((person: any) => person.userId === ravi.id)
    ).toMatchObject({ name: 'M2', closed: 1, open: 0 });
  });

  it('show members only their own figures', async () => {
    const { body } = await report(ravi);
    expect(body).toMatchObject({
      scope: 'own',
      totals: { closed: 1, open: 0, unassigned: 0 },
    });
    expect(body.people).toHaveLength(1);
    expect((await report(ravi, `&assigneeId=${asha.id}`)).status).toBe(403);
  });

  it('never show cards of docs the person cannot open', async () => {
    const policy = {
      allowedRoles: ['Owner', 'Collaborator'],
      allowedUserIds: [],
      deniedUserIds: [],
    };
    await api(owner, 'PUT', '/access/dashboard.viewTeam', policy);
    const { body } = await report(asha);
    expect(body).toMatchObject({ scope: 'team', totals: { closed: 1 } });
    expect(JSON.stringify(body)).not.toMatch(/Salary|c-secret/);
    expect((await report(asha, '&docId=board2')).body.totals.closed).toBe(0);
    await api(owner, 'DELETE', '/access/dashboard.viewTeam');
  });

  it('follow another list of done statuses', async () => {
    await api(owner, 'PATCH', '/reports/settings', {
      doneStatuses: ['In progress'],
    });
    expect((await report(owner)).body.totals).toMatchObject({ closed: 1 });
    const { body } = await api(owner, 'PATCH', '/reports/settings', {
      doneStatuses: ['Done', 'Completed', 'Closed'],
    });
    expect(body).toEqual({
      doneStatuses: ['Done', 'Completed', 'Closed'],
      timezone: 'Asia/Kolkata',
    });
    expect((await report(owner)).body.totals).toMatchObject({ closed: 2 });
  });
});

describe('AI assistants', () => {
  let token: string;
  let tokenId: string;

  it('get a token that is shown once and stored as a hash', async () => {
    const { status, body } = await api(asha, 'POST', '/mcp/tokens', {
      name: 'Claude',
      scope: 'read_write',
    });
    expect(status).toBe(201);
    ({ token, id: tokenId } = body);
    const list = await api(asha, 'GET', '/mcp/tokens');
    expect(list.body).toMatchObject([
      { id: tokenId, status: 'active', hint: `…${token.slice(-4)}` },
    ]);
    expect(JSON.stringify(list.body)).not.toContain(token);
    const { rows } = await db.query('SELECT t::text AS dump FROM mcp_tokens t');
    expect(rows[0]!.dump).not.toContain(token);
    expect(rows[0]!.dump).not.toContain('aff_rt');
    const others = (await api(ravi, 'GET', '/mcp/tokens')).body;
    expect(others.some(({ id }: any) => id === tokenId)).toBe(false);
    expect((await api(ravi, 'DELETE', `/mcp/tokens/${tokenId}`)).status).toBe(
      404
    );
  });

  it('see the tasks of the person and no delete tool', async () => {
    expect(
      (await mcp(token, 'initialize', { protocolVersion: '2025-06-18' })).body
        .result.protocolVersion
    ).toBe('2025-06-18');
    const { body } = await mcp(token, 'tools/list');
    expect(body.result.tools.map(({ name }: any) => name)).toEqual([
      'list_tasks',
      'update_task',
      'add_task',
      'add_task_note',
      'get_task_activity',
      'add_task_comment',
    ]);
    const mine = await tool(token, 'list_tasks', { assignee: 'me' });
    expect(mine.tasks.map(({ taskId }: any) => taskId)).toEqual(['c-open']);
    expect(mine.boards).toMatchObject([
      { docId: 'board1', statuses: ['To do', 'In progress', 'Done'] },
    ]);
    expect(
      JSON.stringify(await tool(token, 'list_tasks', { includeDone: true }))
    ).not.toMatch(/Salary|Never/);
  });

  it('change a card as the person, visible to other clients at once', async () => {
    await editor.load('board1');
    const live = editor.nextUpdate('board1');
    const before = Date.now();
    const changed = await tool(token, 'update_task', {
      docId: 'board1',
      taskId: 'c-open',
      status: 'done',
      assignees: ['me', ravi.email],
      dueDate: '2027-03-01',
    });
    expect(changed).toMatchObject({ status: 'Done', dueDate: '2027-03-01' });
    expect((await live).editor).toBe(asha.id);

    const doc = await editor.load('board1');
    const card = readBoards(doc, 'Asia/Kolkata')[0]!.cards.find(
      ({ id }) => id === 'c-open'
    )!;
    expect(card).toMatchObject({
      status: 'Done',
      assigneeIds: [asha.id, ravi.id],
      fields: { Priority: 'High' },
    });
    expect(card.statusSince).toBeGreaterThanOrEqual(before);
    const { workspace } = await gql(
      owner,
      'query($id: String!) { workspace(id: $id) { doc(docId: "board1") { lastUpdatedBy { id } } } }',
      { id: ws }
    );
    expect(workspace.doc.lastUpdatedBy.id).toBe(asha.id);
    // The recorded time is the one written to the board.
    expect((await known('c-open', row => row.done)).closed_at.getTime()).toBe(
      card.statusSince
    );
  });

  it('add tasks and notes', async () => {
    const added = await tool(token, 'add_task', {
      docId: 'board1',
      title: 'From Claude',
      assignees: ['me'],
    });
    expect(added).toMatchObject({ title: 'From Claude', status: 'To do' });
    const noted = await tool(token, 'add_task_note', {
      docId: 'board1',
      taskId: added.taskId,
      note: 'Checked.',
    });
    expect(noted.properties.Notes).toMatch(
      /^\[\d{4}-\d\d-\d\d M1\] Checked\.$/
    );
    await known(added.taskId);
  });

  it('cannot do more than the person', async () => {
    expect(
      (
        await tool(token, 'update_task', {
          docId: 'board2',
          taskId: 'c-secret',
          title: 'x',
        })
      ).error
    ).toMatch(/no such doc/);
    expect(
      (await tool(token, 'update_task', { docId: ws, taskId: 'x', title: 'x' }))
        .error
    ).toMatch(/no such doc/);
    expect(
      (
        await tool(token, 'update_task', {
          docId: 'board1',
          taskId: 'c-open',
          extra: 1,
        })
      ).error
    ).toMatch(/extra/i);
    await grantDocRole(owner, ws, 'board1', asha.id, 'Reader');
    expect(
      (
        await tool(token, 'update_task', {
          docId: 'board1',
          taskId: 'c-open',
          title: 'x',
        })
      ).error
    ).toMatch(/not change it/);
    await grantDocRole(owner, ws, 'board1', asha.id, 'Editor');

    const { body } = await api(asha, 'POST', '/mcp/tokens', { name: 'Reader' });
    expect(
      (await mcp(body.token, 'tools/list')).body.result.tools
    ).toHaveLength(2);
    expect(
      (await tool(body.token, 'add_task', { docId: 'board1', title: 'x' }))
        .error
    ).toMatch(/only read/);
    await api(asha, 'DELETE', `/mcp/tokens/${body.id}`);
    expect((await mcp(`${token.slice(0, -1)}_`, 'tools/list')).status).toBe(
      401
    );
  });

  it('keep working when the access token has to be renewed', async () => {
    await service.stop();
    await startService();
    const calls = await Promise.all(
      [1, 2, 3].map(() => tool(token, 'list_tasks'))
    );
    expect(calls.every(({ total }) => total > 0)).toBe(true);
  });

  it('stop when the token is revoked, in AFFiNE as well', async () => {
    const sessions = async () =>
      (await fetch(
        `${process.env.TEST_AFFINE_URL ?? 'http://localhost:3020'}/api/auth/sessions`,
        {
          headers: { cookie: asha.cookie },
        }
      ).then(response => response.json())) as any[];
    const { rows } = await db.query(
      'SELECT affine_session_id AS id FROM mcp_tokens WHERE id = $1',
      [tokenId]
    );
    const active = (list: any[]) =>
      list.some(({ id, revokedAt }) => id === rows[0]!.id && !revokedAt);
    expect(active(await sessions())).toBe(true);
    expect(
      (await api(asha, 'DELETE', `/mcp/tokens/${tokenId}`)).body
    ).toMatchObject({ status: 'revoked', affineSessionEnded: true });
    expect((await mcp(token, 'tools/list')).status).toBe(401);
    expect(active(await sessions())).toBe(false);
  });
});

describe('the connection to AFFiNE', () => {
  it('fails closed while AFFiNE is away and catches up afterwards', async () => {
    slack.state.posts.length = 0;
    await until(
      'watching',
      async () => (await api(owner, 'GET', '/status')).body.watching
    );
    proxy.down();
    const { status, body } = await api(owner, 'GET', '/me');
    expect(status).toBe(503);
    expect(body.error.code).toBe('UNAVAILABLE');
    await editor.change('board1', doc =>
      setCell(doc, 'c-new', 'assignee', [ravi.id])
    );
    proxy.up();
    // The pause between attempts grows up to a minute. It is that long here
    // when AFFiNE has just refused sign-ins because of other tests.
    await until(
      'message',
      () => posts('U00000002').some(text => text.includes('assigned to you')),
      75_000
    );
    await known('c-new', row => row.assignee_ids[0] === ravi.id);
  }, 90_000);

  it('keeps closed cards of a deleted doc for people who could open it', async () => {
    const before = (await report(owner)).body.totals.closed;
    await editor.deleteDoc('board1');
    await editor.unlistPage('board1');
    await until('deletion', async () => {
      const { rows } = await db.query(
        "SELECT 1 FROM docs WHERE doc_id = 'board1' AND state = 'deleted'"
      );
      return rows.length;
    });
    const { body } = await report(owner);
    expect(body.totals).toMatchObject({ closed: before, open: 0 });
    expect(
      body.closedCards
        .filter((card: any) => card.docId === 'board1')
        .every((card: any) => card.deleted)
    ).toBe(true);
    expect((await report(ravi)).body.totals.closed).toBeGreaterThan(0);
  });
});

describe('view-only with the roles of AFFiNE', () => {
  it('works with the session of the owner and can be undone', async () => {
    await editor.push(
      'board4',
      Y.encodeStateAsUpdate(
        createBoard([{ id: 'c4', title: 'x', status: 'To do' }])
      )
    );
    await editor.listPage('board4', 'Fourth');
    const canEdit = async () => {
      const { workspace } = await gql(
        ravi,
        'query($id: String!) { workspace(id: $id) { doc(docId: "board4") { permissions { Doc_Read Doc_Update } } } }',
        { id: ws }
      );
      return workspace.doc.permissions;
    };
    expect(await canEdit()).toEqual({ Doc_Read: true, Doc_Update: true });
    const { body } = await api(owner, 'POST', `/view-only/${ravi.id}`, {
      docIds: ['board4'],
    });
    expect(body).toMatchObject({ changed: 1, failed: [] });
    expect(await canEdit()).toEqual({ Doc_Read: true, Doc_Update: false });
    expect((await api(owner, 'GET', '/view-only')).body).toEqual([
      { userId: ravi.id, docs: 1 },
    ]);
    expect((await api(ravi, 'GET', '/view-only')).status).toBe(403);
    const client = await openClient(ravi, ws);
    await expect(
      client.change('board4', doc => putCard(doc, { id: 'c5', title: 'y' }))
    ).rejects.toThrow(/DENIED/);
    client.close();
    expect(
      (await api(owner, 'DELETE', `/view-only/${ravi.id}`)).body
    ).toMatchObject({ changed: 1 });
    expect(await canEdit()).toEqual({ Doc_Read: true, Doc_Update: true });

    // Without a list: every doc of the workspace, and back again.
    const all = (await api(owner, 'POST', `/view-only/${ravi.id}`, {})).body;
    expect(all).toMatchObject({ failed: [], remaining: 0, next: null });
    expect(all.changed).toBeGreaterThanOrEqual(1);
    expect(await canEdit()).toEqual({ Doc_Read: true, Doc_Update: false });
    const past = await api(owner, 'POST', `/view-only/${ravi.id}`, {
      after: 'zzzz',
    });
    expect(past.body).toMatchObject({ changed: 0, alreadyDone: 0, next: null });
    const again = (await api(owner, 'POST', `/view-only/${ravi.id}`, {})).body;
    expect(again).toMatchObject({
      changed: 0,
      alreadyDone: all.changed + all.alreadyDone,
    });
    // View-only must never open a private doc.
    const grantedOnPrivateDoc = async () => {
      const { workspace } = await gql(
        owner,
        'query($id: String!) { workspace(id: $id) { doc(docId: "board2") { grantedUsersList(pagination: { first: 50 }) { edges { node { user { id } } } } } } }',
        { id: ws }
      );
      return workspace.doc.grantedUsersList.edges.map(
        (edge: any) => edge.node.user.id
      );
    };
    expect(await grantedOnPrivateDoc()).not.toContain(ravi.id);
    const undone = (await api(owner, 'DELETE', `/view-only/${ravi.id}`)).body;
    expect(undone).toMatchObject({ changed: all.changed, failed: [] });
    expect(await grantedOnPrivateDoc()).not.toContain(ravi.id);
  });
});

describe("a board like the team's own, with names instead of members", () => {
  // M1 and M2 are the names of the test accounts.
  const NAMES = ['M1 Sir', 'Alex SIr', 'Robin', 'Tomas Sir'];
  let token: string;
  let tokenId: string;

  beforeAll(async () => {
    slack.state.posts.length = 0;
    await editor.push(
      'real',
      Y.encodeStateAsUpdate(
        createRealBoard(
          [
            {
              id: 'r1',
              title: 'Login fails',
              status: 'In Progress',
              priority: 'High',
              to: 'M1 Sir',
              progress: 40,
              due: Date.now() - 3 * DAY,
            },
            {
              id: 'r2',
              title: 'Slow export',
              status: 'Verifying the Fix',
              priority: 'High',
              to: 'Alex SIr',
              progress: 90,
            },
            {
              id: 'r3',
              title: 'New colours',
              status: 'Todo',
              priority: 'Low',
              to: 'Robin',
            },
            { id: 'r4', title: 'Old work', status: 'Done', to: 'M1 Sir' },
          ],
          NAMES
        )
      )
    );
    await editor.listPage('real', 'Bugs');
    await known('r1');
    const { body } = await api(asha, 'POST', '/mcp/tokens', {
      name: 'Names',
      scope: 'read_write',
    });
    ({ token, id: tokenId } = body);
  });
  afterAll(() => api(asha, 'DELETE', `/mcp/tokens/${tokenId}`));

  it('matches what is clear and lets an admin decide the rest', async () => {
    expect((await api(ravi, 'GET', '/assignee-names')).status).toBe(403);
    const { body } = await api(owner, 'GET', '/assignee-names');
    expect(
      body.map(({ name, userId, source }: any) => [name, userId, source])
    ).toEqual([
      ['Alex SIr', null, 'none'],
      ['M1 Sir', asha.id, 'auto'],
      ['Robin', null, 'none'],
      ['Tomas Sir', null, 'none'],
    ]);
    const put = (name: string, userId: string | null) =>
      api(owner, 'PUT', '/assignee-names', { name, userId });
    expect((await put('Alex SIr', 'nobody')).status).toBe(400);
    const set = await put('alex sir', ravi.id);
    expect(set.body[0]).toMatchObject({
      name: 'Alex SIr',
      userId: ravi.id,
      userName: 'M2',
      source: 'manual',
    });
    // Matching somebody makes no accounts and no members.
    const { workspace } = await gql(
      owner,
      'query($id: String!) { workspace(id: $id) { memberCount } }',
      { id: ws }
    );
    expect(workspace.memberCount).toBe(4);
  });

  it('counts for the people in dashboards', async () => {
    const { body } = await report(owner, '&docId=real');
    expect(body.totals).toMatchObject({
      open: 3,
      overdue: 1,
      unassigned: 0,
      closed: 0,
    });
    expect(
      body.people
        .map(({ name, matched, open }: any) => [name, matched, open])
        .sort()
    ).toEqual([
      ['M1', true, 1],
      ['M2', true, 1],
      ['Robin', false, 1],
    ]);
    const own = (await report(ravi, '&docId=real')).body;
    expect(own).toMatchObject({ scope: 'own', totals: { open: 1 } });
    expect(JSON.stringify(own)).not.toMatch(/Robin|M1/);
    const robin = await report(
      owner,
      `&docId=real&assigneeId=${encodeURIComponent('name:Robin')}`
    );
    expect(robin.body.totals.open).toBe(1);
  });

  it('sends a morning summary with tables', async () => {
    const time = DateTime.now()
      .setZone('Asia/Kolkata')
      .minus({ minutes: 1 })
      .toFormat('HH:mm');
    await api(owner, 'PATCH', '/slack/settings', {
      morningTime: time,
      morningEnabled: true,
    });
    await db.query('DELETE FROM summary_deliveries');
    await db.query(
      "UPDATE slack_settings SET schedule_changed_at = now() - interval '1 day'"
    );
    // Messages about the new cards may arrive in between. They have no blocks.
    const summaryFor = (channel: string) =>
      slack.state.posts.find(post => post.channel === channel && post.blocks);
    await until(
      'summaries',
      () =>
        summaryFor('C0SUMMARY1') &&
        summaryFor('U00000001') &&
        summaryFor('U00000002')
    );
    await api(owner, 'PATCH', '/slack/settings', { morningEnabled: false });
    const blocks = (channel: string) =>
      JSON.stringify(summaryFor(channel)!.blocks);
    expect(blocks('C0SUMMARY1')).toMatch(/M1[\s\S]*Login fails[\s\S]*40%/);
    expect(blocks('C0SUMMARY1')).toContain('Slow export');
    expect(blocks('C0SUMMARY1')).not.toContain('New colours');
    expect(blocks('C0SUMMARY1')).toContain('Robin 1');
    expect(blocks('C0SUMMARY1')).toContain(
      `${PUBLIC}/workspace/${ws}/real?blockIds=r1`
    );
    expect(blocks('U00000001')).toContain('Login fails');
    expect(blocks('U00000001')).not.toMatch(/Slow export|Old work/);
    expect(blocks('U00000002')).toContain('Slow export');
  });

  it('tells the person behind a name about changes', async () => {
    slack.state.posts.length = 0;
    await editor.change('real', doc => {
      setCell(doc, 'r2', 'c-status', 'o0');
      setCell(doc, 'r3', 'c-status', 'o0');
    });
    const moved = () =>
      posts('U00000002').find(text => text?.includes('Verifying the Fix'));
    await until('message', moved);
    expect(moved()).toContain('Verifying the Fix → Deploying');
    expect(moved()).not.toContain('New colours');
    await until('update', () => posts('C0UPDATES1').length);
    // Not about these cards. An older message about their own may still arrive.
    expect(posts('U00000001').join('\n')).not.toMatch(
      /Slow export|New colours/
    );
  });

  it('works for assistants', async () => {
    const mine = await tool(token, 'list_tasks', {
      docId: 'real',
      assignee: 'me',
    });
    expect(mine.tasks).toMatchObject([
      {
        taskId: 'r1',
        priority: 'High',
        progress: 40,
        assignees: [{ id: asha.id, name: 'M1' }],
      },
    ]);
    expect(mine.boards[0].assigneeNames).toEqual(NAMES);
    const others = await tool(token, 'list_tasks', {
      docId: 'real',
      assignee: 'robin',
    });
    expect(others.tasks).toMatchObject([
      { taskId: 'r3', assignees: [{ id: null, name: 'Robin' }] },
    ]);

    const task = { docId: 'real', taskId: 'r1' };
    // By address, by name on the board, and somebody who is not on the list.
    const changed = await tool(token, 'update_task', {
      ...task,
      assignees: [ravi.email],
      priority: 'medium',
    });
    expect(changed).toMatchObject({
      assignees: [{ id: ravi.id }],
      priority: 'Mid',
    });
    const doc = await editor.load('real');
    expect(readBoards(doc, 'Asia/Kolkata')[0]!.cards[0]).toMatchObject({
      assigneeIds: ['name:Alex SIr'],
    });
    expect(
      await tool(token, 'update_task', { ...task, assignees: ['Tomas sir'] })
    ).toMatchObject({ assignees: [{ id: null, name: 'Tomas Sir' }] });
    expect(
      (await tool(token, 'update_task', { ...task, assignees: [owner.email] }))
        .error
    ).toMatch(/not in the list "Work Assigned to"/);
    expect(
      (
        await tool(token, 'update_task', {
          ...task,
          assignees: ['me', ravi.email],
        })
      ).error
    ).toMatch(/only one person/);
    expect(
      await tool(token, 'add_task', {
        docId: 'real',
        title: 'Added',
        assignees: ['me'],
        status: 'Reported',
      })
    ).toMatchObject({ status: 'Reported', assignees: [{ id: asha.id }] });
  });

  it('forgets a choice', async () => {
    const response = await api(
      owner,
      'DELETE',
      '/assignee-names?name=Alex%20SIr'
    );
    expect(
      response.body.find(({ name }: any) => name === 'Alex SIr')
    ).toMatchObject({ source: 'none', userId: null });
  });
});
