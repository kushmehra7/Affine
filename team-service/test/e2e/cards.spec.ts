import { createHmac, randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { readBoards } from '../../src/board/read.js';
import { loadConfig } from '../../src/config.js';
import type { Database } from '../../src/db/index.js';
import { createService } from '../../src/service.js';
import {
  AFFINE_URL,
  BOT_EMAIL,
  createWorkspace,
  gql,
  grantDocRole,
  openClient,
  setDefaultRole,
  signIn,
  until,
  type User,
} from '../helpers/affine.js';
import { createBoard, putCard, setCell } from '../helpers/board.js';
import { freshDatabase, TEST_DATABASE_URL } from '../helpers/db.js';
import { FAKE_TOKEN, startFakeSlack } from '../helpers/fake-slack.js';

/** Comments, history and protected fields against an unmodified AFFiNE. */
const PUBLIC = 'https://affine.example.test';
const SECRET = 'signing-secret-of-the-tests';
const DAY = 86_400_000;
const T0 = Date.parse('2027-01-10T00:00:00+05:30');

let db: Database;
let slack: Awaited<ReturnType<typeof startFakeSlack>>;
let service: ReturnType<typeof createService>;
let base: string;
let ws: string;
let owner: User, bot: User, asha: User, ravi: User, viewer: User;
type Client = Awaited<ReturnType<typeof openClient>>;
let ashaEditor: Client, raviEditor: Client;

const api = async (user: User, method: string, path: string, body?: object) => {
  const response = await fetch(`${base}/team-api/v1/workspaces/${ws}${path}`, {
    method,
    headers: {
      cookie: user.cookie,
      ...(body && { 'content-type': 'application/json' }),
      ...(method !== 'GET' && { origin: PUBLIC, 'x-team-api': '1' }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};
const activity = async (user: User, card = 'a', doc = 'board') =>
  (await api(user, 'GET', `/cards/${doc}/${card}/activity`)).body;
const dueOf = async (card: string) =>
  readBoards(await ashaEditor.load('board'), 'Asia/Kolkata')[0]!.cards.find(
    ({ id }) => id === card
  )!.due;
const known = (card: string, check: (row: any) => unknown = Boolean) =>
  until(`card ${card}`, async () => {
    const { rows } = await db.query('SELECT * FROM cards WHERE card_id = $1', [
      card,
    ]);
    return rows[0] && check(rows[0]);
  });
const posts = (channel: string) =>
  slack.state.posts
    .filter(post => post.channel === channel)
    .map(({ text }) => text)
    .join('\n');

beforeAll(async () => {
  [owner, bot, asha, ravi, viewer] = (await Promise.all(
    [
      'owner@example.test',
      BOT_EMAIL,
      'm1@example.test',
      'm2@example.test',
      'm3@example.test',
    ].map(signIn)
  )) as [User, User, User, User, User];
  db = await freshDatabase();
  slack = await startFakeSlack([
    { id: 'U00000001', name: 'Asha', email: asha.email },
    { id: 'U00000002', name: 'Ravi', email: ravi.email },
    { id: 'U00000003', name: 'Viewer', email: viewer.email },
    { id: 'U00000004', name: 'Guest', email: 'guest@example.test' },
  ]);
  ws = await createWorkspace(owner, [bot, asha, ravi, viewer]);
  ashaEditor = await openClient(asha, ws);
  raviEditor = await openClient(ravi, ws);
  await ashaEditor.push(
    'board',
    Y.encodeStateAsUpdate(
      createBoard(
        ['a', 'b', 'c'].map(id => ({
          id,
          title: `Task ${id}`,
          status: 'To do',
          due: T0,
          createdBy: asha.id,
        }))
      )
    )
  );
  await ashaEditor.listPage('board', 'Board');
  await grantDocRole(asha, ws, 'board', viewer.id, 'Reader');
  await ashaEditor.push(
    'secret',
    Y.encodeStateAsUpdate(
      createBoard([{ id: 's', title: 'Secret', status: 'To do' }])
    )
  );
  await ashaEditor.listPage('secret', 'Secret');
  await setDefaultRole(asha, ws, 'secret', 'None');
  await grantDocRole(asha, ws, 'secret', bot.id, 'Reader');
  service = createService(
    loadConfig({
      HOST: '127.0.0.1',
      PORT: '0',
      LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
      DATABASE_URL: TEST_DATABASE_URL,
      AFFINE_URL,
      PUBLIC_URL: PUBLIC,
      AFFINE_BOT_EMAIL: bot.email,
      AFFINE_BOT_PASSWORD: process.env.TEST_AFFINE_PASSWORD ?? '',
      AFFINE_WORKSPACE_IDS: ws,
      TEAM_SERVICE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      SLACK_API_URL: slack.url,
      SLACK_SIGNING_SECRET: SECRET,
      SYNC_DEBOUNCE_MS: '100',
      SYNC_BOARD_INTERVAL_MS: '100',
      SYNC_OTHER_DOC_INTERVAL_MS: '100',
      SYNC_CATCHUP_MS: '4000',
      NOTIFY_GROUP_MS: '300',
      NOTIFY_TICK_MS: '100',
      AUTH_CACHE_MS: '0',
    })
  );
  base = (await service.start()).replace('0.0.0.0', '127.0.0.1');
  await until(
    'first look',
    async () =>
      (await db.query("SELECT 1 FROM cards WHERE card_id IN ('a', 's')")).rows
        .length === 2,
    100_000
  );
  const saved = await api(owner, 'PATCH', '/slack/settings', {
    enabled: true,
    botToken: FAKE_TOKEN,
  });
  expect(saved.status).toBe(200);
}, 130_000);

afterAll(async () => {
  ashaEditor?.close();
  raviEditor?.close();
  await service?.stop();
  await slack?.close();
  await db?.close();
  if (ws)
    await gql(owner, 'mutation($id: String!) { deleteWorkspace(id: $id) }', {
      id: ws,
    });
});

describe('protected fields', () => {
  it('are put back when changed past the app, until the creator approves', async () => {
    await raviEditor.change('board', doc => setCell(doc, 'a', 'due', T0 + DAY));
    const request = await until('request', async () => {
      const { requests } = await activity(asha);
      return requests[0];
    });
    expect(request).toMatchObject({
      field: 'Due date',
      from: '10 Jan 2027',
      to: '11 Jan 2027',
      requestedBy: ravi.id,
      deciderIds: [asha.id],
      canDecide: true,
      canCancel: false,
    });
    await until('old value', async () => (await dueOf('a')) === T0);
    await until('Slack', () => posts('U00000001').includes('asks to change'));

    expect((await api(asha, 'GET', '/me')).body).toMatchObject({
      requestsToDecide: 1,
      protectedFields: { dueDate: true, names: [] },
    });
    const refused = await api(
      ravi,
      'POST',
      `/requests/${request.id}/decision`,
      {
        approve: true,
      }
    );
    expect(refused.status).toBe(403);
    // Being the owner is not enough while the creator is here.
    expect(
      (
        await api(owner, 'POST', `/requests/${request.id}/decision`, {
          approve: true,
        })
      ).status
    ).toBe(403);

    const answers = await Promise.all(
      [true, true].map(approve =>
        api(asha, 'POST', `/requests/${request.id}/decision`, { approve })
      )
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await dueOf('a')).toBe(T0 + DAY);
    await until('history', async () => {
      const { items } = await activity(ravi);
      return items.some(
        (item: any) =>
          item.type === 'change' &&
          item.actorIds.join() === asha.id &&
          item.changes[0]?.to === '11 Jan 2027'
      );
    });
    const { items } = await activity(ravi);
    expect(
      items
        .filter((item: any) => item.type === 'request')
        .map((item: any) => [item.event, item.actorId])
    ).toEqual([
      ['approved', asha.id],
      ['requested', ravi.id],
    ]);
    await until('Slack', () => posts('U00000002').includes('approved'));
  });

  it('let the creator change them, and nobody undoes it', async () => {
    await ashaEditor.change('board', doc => setCell(doc, 'b', 'due', T0 + DAY));
    await known('b', row => row.due.getTime() === T0 + DAY);
    await new Promise(resolve => setTimeout(resolve, 1000));
    expect(await dueOf('b')).toBe(T0 + DAY);
    expect((await activity(asha, 'b')).requests).toEqual([]);
  });

  it('are asked for in the app', async () => {
    const path = '/cards/board/c/requests';
    const ask = (user: User, body: object) => api(user, 'POST', path, body);
    const wish = { columnId: 'due', value: T0 + 3 * DAY, reason: 'Late data' };
    expect((await ask(viewer, wish)).status).toBe(403);
    expect((await ask(asha, wish)).status).toBe(400);
    expect((await ask(ravi, { ...wish, value: 'soon' })).status).toBe(400);
    expect((await ask(ravi, { ...wish, value: T0 })).status).toBe(400);
    expect(
      (await ask(ravi, { columnId: 'priority', value: 'priority-high' })).status
    ).toBe(400);
    const first = await ask(ravi, wish);
    expect(first).toMatchObject({
      status: 200,
      body: { state: 'pending', reason: 'Late data', canCancel: true },
    });
    const second = await ask(ravi, { ...wish, value: null });
    expect(second.body).toMatchObject({ to: null });
    const list = await api(ravi, 'GET', '/requests');
    expect(list.body.toDecide).toEqual([]);
    expect(list.body.own.map(({ id }: any) => id)).toEqual([second.body.id]);
    expect(list.body.people.map(({ id }: any) => id).sort()).toEqual(
      [asha.id, ravi.id].sort()
    );
    expect(
      (await api(asha, 'DELETE', `/requests/${second.body.id}`)).status
    ).toBe(403);
    expect(
      (
        await api(asha, 'POST', `/requests/${second.body.id}/decision`, {
          approve: false,
          reason: 'Keep it',
        })
      ).body
    ).toMatchObject({ state: 'rejected', canDecide: false });
    expect(await dueOf('c')).toBe(T0);
    expect(
      (await api(ravi, 'DELETE', `/requests/${second.body.id}`)).status
    ).toBe(400);
  });

  it('are chosen by admins', async () => {
    expect((await api(ravi, 'GET', '/protected-fields')).status).toBe(403);
    const { body } = await api(owner, 'PUT', '/protected-fields', {
      dueDate: false,
      names: ['priority', 'Notes'],
    });
    expect(body).toMatchObject({
      dueDate: false,
      names: ['priority', 'Notes'],
      available: ['Assignee', 'Priority'],
    });
    await until('noted', async () => {
      const { rows } = await db.query('SELECT 1 FROM docs WHERE read_again');
      return !rows.length;
    });
    await raviEditor.change('board', doc => {
      setCell(doc, 'c', 'due', T0 + DAY);
      setCell(doc, 'c', 'priority', 'priority-high');
    });
    await until('request', async () =>
      (await activity(asha, 'c')).requests.some(
        (item: any) => item.field === 'Priority'
      )
    );
    expect(await dueOf('c')).toBe(T0 + DAY);
    await api(owner, 'PUT', '/protected-fields', { dueDate: true, names: [] });
    await until('noted', async () => {
      const { rows } = await db.query('SELECT 1 FROM docs WHERE read_again');
      return !rows.length;
    });
  });
});

describe('comments', () => {
  const path = '/cards/board/a/comments';

  it('are written, changed and deleted by their author', async () => {
    const { status, body } = await api(ravi, 'POST', path, {
      body: 'Looks <b>good</b>',
      mentions: [asha.id],
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ authorId: ravi.id, canEdit: true });
    await until('Slack', () => posts('U00000001').includes('commented'));
    expect(posts('U00000002')).not.toContain('commented');

    const one = `/comments/${body.id}`;
    expect((await api(asha, 'PATCH', one, { body: 'x' })).status).toBe(403);
    expect((await api(asha, 'DELETE', one)).status).toBe(403);
    expect(
      (await api(ravi, 'PATCH', one, { body: 'Better' })).body
    ).toMatchObject({ body: 'Better', mentions: [asha.id] });
    // The owner is an admin of the service.
    expect((await api(owner, 'DELETE', one)).body).toMatchObject({
      body: null,
      mentions: [],
      canEdit: false,
    });
    expect((await api(ravi, 'PATCH', one, { body: 'x' })).status).toBe(404);
    const { items } = await activity(ravi);
    expect(items.find((item: any) => item.id === body.id)).toMatchObject({
      type: 'comment',
      body: null,
    });
  });

  it('are read by viewers, who cannot write', async () => {
    const seen = await activity(viewer);
    expect(seen.canComment).toBe(false);
    expect(seen.items.length).toBeGreaterThan(0);
    expect((await api(viewer, 'POST', path, { body: 'Hi' })).status).toBe(403);
  });

  it('say nothing about boards somebody cannot open', async () => {
    for (const doc of ['secret', 'no-such-doc', ws]) {
      const at = `/cards/${doc}/s`;
      for (const [method, end, body] of [
        ['GET', '/activity', undefined],
        ['POST', '/comments', { body: 'Hi' }],
        ['POST', '/requests', { columnId: 'due', value: null }],
      ] as const)
        expect((await api(ravi, method, at + end, body)).status).toBe(404);
    }
    const { body } = await api(asha, 'POST', '/cards/secret/s/comments', {
      body: 'Between us',
      mentions: [ravi.id],
    });
    expect((await api(ravi, 'DELETE', `/comments/${body.id}`)).status).toBe(
      404
    );
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(posts('U00000002')).not.toContain('Between us');
  });

  it('need a card that exists, and work on a brand-new one', async () => {
    expect(
      (await api(asha, 'POST', '/cards/board/nope/comments', { body: 'x' }))
        .status
    ).toBe(404);
    expect(await activity(asha, 'nope')).toMatchObject({ items: [] });
    await raviEditor.change('board', doc =>
      putCard(doc, {
        id: 'new',
        title: 'New',
        status: 'To do',
        createdBy: ravi.id,
      })
    );
    expect(
      (await api(asha, 'POST', '/cards/board/new/comments', { body: 'First' }))
        .status
    ).toBe(200);
  });

  it('can be switched off for people', async () => {
    const key = '/access/cards.comment';
    await api(owner, 'PUT', key, {
      allowedRoles: ['Collaborator'],
      allowedUserIds: [],
      deniedUserIds: [ravi.id],
    });
    expect((await activity(ravi)).canComment).toBe(false);
    expect((await api(ravi, 'POST', path, { body: 'Hi' })).status).toBe(403);
    await api(owner, 'DELETE', key);
  });

  it('stand next to history from before changes were stored', async () => {
    await db.query(
      `INSERT INTO card_events (workspace_id, doc_id, card_id, type, at, snapshot)
       VALUES ($1, 'board', 'b', 'changed', now(), $2)`,
      [
        ws,
        JSON.stringify({
          title: 'Older name',
          status: 'To do',
          assigneeIds: [],
          due: T0 + DAY,
        }),
      ]
    );
    expect((await activity(asha, 'b')).items[0]).toMatchObject({
      actorIds: [],
      changes: [{ field: 'Title', from: 'Task b', to: 'Older name' }],
    });
  });

  it('come in pages, each entry once', async () => {
    await db.query(
      `INSERT INTO card_comments (workspace_id, doc_id, card_id, author_id, body, created_at)
       SELECT $1, 'board', 'b', $2, 'No ' || n, '2027-01-01T00:00:00Z'
       FROM generate_series(1, 120) AS n`,
      [ws, ravi.id]
    );
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const { body }: any = await api(
        asha,
        'GET',
        `/cards/board/b/activity${next ? `?before=${next}` : ''}`
      );
      seen.push(...body.items.map(({ id }: any) => id));
      next = body.next;
    } while (next);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThan(121);
    expect(
      (await api(asha, 'GET', '/cards/board/b/activity?before=junk')).status
    ).toBe(400);
  });
});

it('assistants ask as well, and read what happened', async () => {
  // AFFiNE limits new sessions, and other test files open some as well.
  const token = await until(
    'token',
    async () => {
      const { status, body } = await api(ravi, 'POST', '/mcp/tokens', {
        name: 'Test',
        scope: 'read_write',
      });
      if (status === 201) return body;
      await new Promise(resolve => setTimeout(resolve, 15_000));
      return undefined;
    },
    80_000
  );
  const tool = async (name: string, args: object) => {
    const response = await fetch(`${base}/team-api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const answer = (await response.json()) as any;
    const { result } = answer;
    if (!result) throw new Error(JSON.stringify(answer));
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[1].text);
  };
  const task = { docId: 'board', taskId: 'a' };
  const before = await dueOf('a');
  const changed = await tool('update_task', {
    ...task,
    status: 'In progress',
    dueDate: '2027-02-01',
  });
  expect(changed).toMatchObject({
    status: 'In progress',
    waitingForApproval: [{ field: 'Due date', askedFrom: [{ id: asha.id }] }],
  });
  await tool('update_task', { ...task, dueDate: '2027-02-02' });
  expect(await dueOf('a')).toBe(before);
  await tool('add_task_comment', { ...task, comment: 'From the assistant' });
  const seen = await tool('get_task_activity', task);
  expect(seen.requests).toMatchObject([
    { to: '2 Feb 2027', requestedBy: ravi.id },
  ]);
  expect(seen.items[0]).toMatchObject({ body: 'From the assistant' });

  const added = await tool('add_task', { docId: 'board', title: 'Mine' });
  await tool('update_task', {
    docId: 'board',
    taskId: added.taskId,
    dueDate: '2027-02-01',
  });
  await known(added.taskId, row => row.due && row.created_by === ravi.id);
}, 110_000);

describe('buttons in Slack', () => {
  const press = async (
    slackUserId: string,
    action: { action_id: string; value?: string; selected_option?: object },
    { secret = SECRET, workspace = ws, url = `${slack.url}/answer` } = {}
  ) => {
    const before = slack.state.answers.length;
    const body = new URLSearchParams({
      payload: JSON.stringify({
        type: 'block_actions',
        user: { id: slackUserId },
        response_url: url,
        actions: [{ block_id: `${workspace}/1`, ...action }],
      }),
    }).toString();
    const time = String(Math.floor(Date.now() / 1000));
    const response = await fetch(`${base}/team-api/slack/interactions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-slack-request-timestamp': time,
        'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}`,
      },
      body,
    });
    if (response.status !== 200) return String(response.status);
    await until('answer', () => slack.state.answers.length > before);
    return slack.state.answers.at(-1)!;
  };
  const statusOf = async (card: string) =>
    readBoards(await ashaEditor.load('board'), 'Asia/Kolkata')[0]!.cards.find(
      ({ id }) => id === card
    )!.status;
  const done = { action_id: 'task_done', value: 'board/d' };
  const buttonsOf = (channel: string) =>
    slack.state.posts
      .filter(post => post.channel === channel)
      .flatMap(({ blocks = [] }) =>
        blocks.flatMap(block => [block.accessory, ...(block.elements ?? [])])
      )
      .filter(Boolean);

  beforeAll(async () => {
    slack.state.posts.length = 0;
    await ashaEditor.change('board', doc =>
      putCard(doc, {
        id: 'd',
        title: 'Task d',
        status: 'To do',
        due: T0,
        createdBy: asha.id,
        assignees: [ravi.id, viewer.id],
      })
    );
    await known('d');
  });

  it('are there only for people who may change the board', async () => {
    await until('messages', () =>
      ['U00000002', 'U00000003'].every(id => posts(id).includes('Task d'))
    );
    expect(buttonsOf('U00000002')).toMatchObject([done]);
    expect(buttonsOf('U00000003')).toEqual([]);
  });

  it('do nothing for strangers, readers and forged calls', async () => {
    expect(
      await press('U00000002', done, { secret: 'another-secret-12345' })
    ).toBe('401');
    expect(await press('U00000004', done)).toContain('not linked');
    expect(await press('U00000003', done)).toContain('not change it');
    expect(await press('U00000002', { ...done, value: 'secret/s' })).toContain(
      'does not exist'
    );
    expect(await press('U00000002', done, { workspace: 'other' })).toBe(
      'Not found.'
    );
    expect(await statusOf('d')).toBe('To do');
  });

  it('mark a task done in the name of the person', async () => {
    expect(await press('U00000002', done)).toBe('*Task d* is now in Done.');
    expect(await statusOf('d')).toBe('Done');
    expect(await press('U00000002', done)).toContain('is already in Done');
    await until('history', async () =>
      (await activity(asha, 'd')).items.some(
        (item: any) =>
          item.type === 'change' &&
          item.changes[0]?.to === 'Done' &&
          item.actorIds.join() === ravi.id
      )
    );
  });

  it('decide a request, by its creator only', async () => {
    const ask = async (value: number) =>
      (
        await api(ravi, 'POST', '/cards/board/d/requests', {
          columnId: 'due',
          value,
        })
      ).body.id as string;
    const id = await ask(T0 + 5 * DAY);
    await until('buttons', () =>
      buttonsOf('U00000001').some(({ value }) => value === id)
    );
    expect(posts('U00000001')).toContain('Open the card to approve or reject');
    const approve = { action_id: 'request_approve', value: id };
    expect(await press('U00000002', approve)).toContain('Only the creator');
    expect(await press('U00000001', approve)).toBe(
      'Approved: Due date of *Task d* is now 15 Jan 2027.'
    );
    expect(await press('U00000001', approve)).toContain('already settled');
    await known('d', row => row.due.getTime() === T0 + 5 * DAY);
    // The bot wrote it. It must count as the creator's own change.
    await new Promise(resolve => setTimeout(resolve, 800));
    expect(await dueOf('d')).toBe(T0 + 5 * DAY);
    expect((await activity(asha, 'd')).requests).toEqual([]);

    const second = await ask(T0 + 9 * DAY);
    expect(
      await press('U00000001', { action_id: 'request_reject', value: second })
    ).toBe('Rejected: Due date of *Task d* stays 15 Jan 2027.');
    expect(await dueOf('d')).toBe(T0 + 5 * DAY);
  });
});
