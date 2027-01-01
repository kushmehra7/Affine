import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { createRegistry } from '../../src/access/registry.js';
import { AccessService } from '../../src/access/service.js';
import { AffineApi } from '../../src/affine/api.js';
import { Bot } from '../../src/affine/bot.js';
import { SyncConnection } from '../../src/affine/sync.js';
import type { Database } from '../../src/db/index.js';
import { silentLogger } from '../../src/log.js';
import { TrackerStore } from '../../src/tracker/store.js';
import { Watcher } from '../../src/worker/watcher.js';
import {
  AFFINE_URL,
  BOT_EMAIL,
  createWorkspace,
  gql,
  openClient,
  signIn,
  until,
  type User,
} from '../helpers/affine.js';
import { createBoard, setCell, statusId } from '../helpers/board.js';
import { freshDatabase } from '../helpers/db.js';

/** How much the watcher asks of AFFiNE, and what it survives. */
let db: Database;
let owner: User, botUser: User;
let ws: string;
let editor: Awaited<ReturnType<typeof openClient>>;
let watcher: Watcher;
let bot: Bot;
const warnings: object[] = [];
const load = vi.spyOn(SyncConnection.prototype, 'load');
const loadsOf = (docId: string) =>
  load.mock.calls.filter(call => call[1] === docId).length;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

beforeAll(async () => {
  [owner, botUser] = (await Promise.all([
    signIn('owner@example.test'),
    signIn(BOT_EMAIL),
  ])) as [User, User];
  db = await freshDatabase();
  ws = await createWorkspace(owner, [botUser]);
  const api = new AffineApi(AFFINE_URL, '0.27.5');
  bot = new Bot(api, {
    AFFINE_BOT_EMAIL: botUser.email,
    AFFINE_BOT_PASSWORD: process.env.TEST_AFFINE_PASSWORD ?? '',
  });
  watcher = new Watcher(
    {
      api,
      bot,
      db,
      store: new TrackerStore(db),
      access: new AccessService(db, createRegistry()),
      log: { ...silentLogger, warn: data => warnings.push(data) },
      config: {
        AFFINE_URL,
        AFFINE_CLIENT_VERSION: '0.27.5',
        SYNC_DEBOUNCE_MS: 100,
        SYNC_BOARD_INTERVAL_MS: 500,
        SYNC_OTHER_DOC_INTERVAL_MS: 60_000,
        SYNC_CATCHUP_MS: 700,
      },
    },
    [ws]
  );
  // Started before anybody has opened the workspace.
  watcher.start();
  // AFFiNE allows few sign-ins a minute. After another test file the bot has
  // to wait for its turn, which also proves that it keeps trying.
  await until('connection', () => watcher.connected, 100_000).catch(error => {
    throw new Error(`${error.message}: ${JSON.stringify(warnings)}`);
  });
  editor = await openClient(owner, ws);
}, 120_000);

afterAll(async () => {
  await watcher?.stop();
  editor?.close();
  await db?.close();
  if (ws)
    await gql(owner, 'mutation($id: String!) { deleteWorkspace(id: $id) }', {
      id: ws,
    });
});

const card = async (id: string) =>
  (await db.query('SELECT * FROM cards WHERE card_id = $1', [id])).rows[0];

it('picks up a workspace that was empty at first', async () => {
  await editor.push(
    'board',
    Y.encodeStateAsUpdate(
      createBoard([{ id: 'a', title: 'A', status: 'To do' }])
    )
  );
  await editor.listPage('board', 'Board');
  const text = new Y.Doc();
  text.getMap('blocks').set('x', new Y.Map([['sys:id', 'x']]));
  await editor.push('text', Y.encodeStateAsUpdate(text));
  await editor.listPage('text', 'Text');
  await until('card', () => card('a'));
  await until('text doc', () => loadsOf('text'));
});

it('loads nothing while nothing changes', async () => {
  await pause(1500);
  const before = load.mock.calls.length;
  await pause(2500);
  expect(load.mock.calls.length).toBe(before);
});

it('loads a text once a minute at most, a board as often as set', async () => {
  const before = [loadsOf('text'), loadsOf('board')];
  for (let i = 0; i < 20; i++) {
    await editor.change('text', doc => doc.getMap('blocks').set(`x${i}`, i));
    await editor.change('board', doc =>
      setCell(doc, 'a', 'due', Date.now() + i)
    );
    await pause(50);
  }
  await pause(1000);
  expect(loadsOf('text') - before[0]!).toBe(0);
  expect(loadsOf('board') - before[1]!).toBeGreaterThan(0);
  expect(loadsOf('board') - before[1]!).toBeLessThan(10);
});

it('skips a doc that cannot be handled and goes on with the others', async () => {
  const broken = createBoard([
    { id: 'broken\u0000id', title: 'x', status: 'To do' },
  ]);
  await editor.push('broken', Y.encodeStateAsUpdate(broken));
  await editor.listPage('broken', 'Broken');
  await until('attempt', () => loadsOf('broken'));
  await editor.change('board', doc =>
    setCell(doc, 'a', 'status', statusId('Done'))
  );
  await until('change', async () => (await card('a'))!.done);
  expect(watcher.connected).toBe(true);
});

it('hides boards while the bot is not a member and returns with it', async () => {
  await gql(
    owner,
    'mutation($w: String!, $u: String!) { revokeMember(workspaceId: $w, userId: $u) }',
    { w: ws, u: botUser.id }
  );
  await until('disconnect', () => !watcher.connected || undefined);
  const { inviteMembers } = await gql(
    owner,
    'mutation($id: String!, $emails: [String!]!) { inviteMembers(workspaceId: $id, emails: $emails) { inviteId } }',
    { id: ws, emails: [botUser.email] }
  );
  await gql(
    botUser,
    'mutation($id: String!) { acceptInviteById(inviteId: $id) }',
    { id: inviteMembers[0].inviteId }
  );
  await editor.change('board', doc =>
    setCell(doc, 'a', 'status', statusId('To do'))
  );
  await until('change', async () => !(await card('a'))!.done, 25_000);
});
