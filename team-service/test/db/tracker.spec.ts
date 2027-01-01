import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type * as Y from 'yjs';

import type { DocAccess } from '../../src/affine/api.js';
import { readBoards } from '../../src/board/read.js';
import { type Database, ensureWorkspace } from '../../src/db/index.js';
import { migrate } from '../../src/db/migrate.js';
import { loadCards, loadDocs } from '../../src/reports/cards.js';
import { TrackerStore } from '../../src/tracker/store.js';
import {
  createBoard,
  putCard,
  removeCard,
  setCell,
  statusId,
} from '../helpers/board.js';
import { freshDatabase } from '../helpers/db.js';
import { createRealBoard, setReal } from '../helpers/real-board.js';

const OPEN: DocAccess = {
  defaultRole: 'Manager',
  grants: [{ userId: 'owner', role: 'Owner' }],
};
const T0 = Date.parse('2027-01-10T06:00:00Z');
const MIN = 60_000;

let db: Database;
let store: TrackerStore;
let count = 0;
let ws: string;

beforeAll(async () => {
  db = await freshDatabase();
  store = new TrackerStore(db);
});
afterAll(() => db.close());
beforeEach(async () => {
  ws = `ws-${++count}`;
  await ensureWorkspace(db, ws);
  await db.query(
    "INSERT INTO slack_settings (workspace_id, enabled, updates_channel_id) VALUES ($1, true, 'C1')",
    [ws]
  );
});

const observe = (doc: Y.Doc, now: number, extra: object = {}) => {
  const boards = readBoards(doc, 'Asia/Kolkata');
  return store.record(
    ws,
    {
      docId: 'd',
      storageId: 'd',
      title: 'Doc',
      trashed: false,
      createdAt: null,
      clock: now,
      access: OPEN,
      boards: boards.map(board => ({
        id: board.id,
        title: board.title,
        statuses: board.statusColumn.options.map(({ name }) => name),
        assigneeNames: board.assigneeNames,
      })),
      cards: boards.flatMap(({ cards }) => cards),
      ...extra,
    },
    now
  );
};
const card = async (id: string) =>
  (await loadCards(db, ws, ['d'])).find(({ cardId }) => cardId === id);
const outbox = async () =>
  (
    await db.query(
      'SELECT target, card_id, kind FROM outbox WHERE workspace_id = $1 ORDER BY id',
      [ws]
    )
  ).rows.map(row => `${row.target} ${row.kind} ${row.card_id}`);
const events = async () =>
  (
    await db.query(
      'SELECT type, card_id FROM card_events WHERE workspace_id = $1 ORDER BY id',
      [ws]
    )
  ).rows.map(row => `${row.type} ${row.card_id}`);

describe('following a board', () => {
  it('starts silently and counts nothing as closed or created', async () => {
    const doc = createBoard([
      { id: 'a', title: 'A', status: 'To do', assignees: ['u1'] },
      { id: 'b', title: 'B', status: 'Done', assignees: ['u1'] },
    ]);
    await observe(doc, T0);
    expect(await outbox()).toEqual([]);
    expect(await events()).toEqual(['baseline a', 'baseline b']);
    expect(await card('b')).toMatchObject({
      done: true,
      closedAt: null,
      createdAt: null,
    });
  });

  it('finds the same thing twice without doing anything twice', async () => {
    const doc = createBoard([
      { id: 'a', title: 'A', status: 'To do', assignees: ['u1'] },
    ]);
    await observe(doc, T0);
    setCell(doc, 'a', 'status', statusId('Done'));
    await observe(doc, T0 + MIN);
    await observe(doc, T0 + 2 * MIN);
    await observe(doc, T0 + 3 * MIN);
    expect(await outbox()).toEqual(['user:u1 changed a', 'channel changed a']);
    expect(await events()).toEqual(['baseline a', 'changed a']);
    expect((await card('a'))!.closedAt).toBe(T0 + MIN);
  });

  it('uses the time from the board when it is possible', async () => {
    const doc = createBoard([{ id: 'a', title: 'A', status: 'To do' }]);
    await observe(doc, T0);
    setCell(doc, 'a', 'status', statusId('Done'), {
      enteredAt: { [statusId('Done')]: T0 + 5 * MIN },
    });
    await observe(doc, T0 + 60 * MIN);
    expect((await card('a'))!.closedAt).toBe(T0 + 5 * MIN);
  });

  it('records new, reassigned, reopened and deleted cards', async () => {
    const doc = createBoard([
      { id: 'a', title: 'A', status: 'To do', assignees: ['u1'] },
    ]);
    await observe(doc, T0);
    putCard(doc, {
      id: 'n',
      title: 'N',
      status: 'To do',
      assignees: ['u2'],
      createdAt: 5,
    });
    setCell(doc, 'a', 'assignee', ['u2']);
    setCell(doc, 'a', 'status', statusId('Done'));
    await observe(doc, T0 + MIN);
    // Both the old and the new assignee hear about it.
    expect(await outbox()).toEqual([
      'user:u1 changed a',
      'user:u2 changed a',
      'channel changed a',
      'user:u2 created n',
      'channel created n',
    ]);
    // An old text turned into a card is new on the board now, not in 1970.
    expect((await card('n'))!.createdAt).toBe(T0 + MIN);
    expect(await card('a')).toMatchObject({ closedAssigneeIds: ['u2'] });

    setCell(doc, 'a', 'status', statusId('To do'));
    await observe(doc, T0 + 2 * MIN);
    expect(await card('a')).toMatchObject({ done: false, closedAt: null });

    setCell(doc, 'a', 'status', statusId('Done'));
    await observe(doc, T0 + 3 * MIN);
    removeCard(doc, 'a');
    await observe(doc, T0 + 4 * MIN);
    expect(await card('a')).toMatchObject({
      deleted: true,
      closedAt: T0 + 3 * MIN,
    });
    expect((await events()).at(-1)).toBe('deleted a');
  });

  it('treats the trash as deleted and the way back as restored', async () => {
    const doc = createBoard([{ id: 'a', title: 'A', status: 'To do' }]);
    await observe(doc, T0);
    await observe(doc, T0 + MIN, { trashed: true });
    expect(await card('a')).toMatchObject({ deleted: true });
    await observe(doc, T0 + 2 * MIN);
    expect(await card('a')).toMatchObject({ deleted: false });
    expect(await events()).toEqual(['baseline a', 'deleted a', 'restored a']);
  });

  it('counts cards of a board that is newer than the tracking', async () => {
    await db.query(
      'UPDATE workspaces SET tracked_since = $2 WHERE workspace_id = $1',
      [ws, new Date(T0)]
    );
    const doc = createBoard([
      { id: 'a', title: 'A', status: 'To do', assignees: ['u1'] },
    ]);
    await observe(doc, T0 + 2 * MIN, { createdAt: T0 + MIN });
    expect(await card('a')).toMatchObject({ createdAt: T0 + 2 * MIN });
    expect(await outbox()).toEqual([]);
  });

  it('ignores the date of a card that is older than its doc', async () => {
    const board = () =>
      createBoard([
        { id: 'old', title: 'Sample', status: 'To do', createdAt: T0 - 9e9 },
        { id: 'own', title: 'Own', status: 'To do', createdAt: T0 - MIN },
      ]);
    // Tracking began after the doc was made.
    await observe(board(), T0, { createdAt: T0 - 2 * MIN });
    expect(await card('old')).toMatchObject({ createdAt: null });
    expect(await card('own')).toMatchObject({ createdAt: T0 - MIN });
    // Without the date of the doc the card is believed.
    await observe(board(), T0, { docId: 'd2', createdAt: null });
    const other = (await loadCards(db, ws, ['d2'])).find(
      ({ cardId }) => cardId === 'old'
    );
    expect(other).toMatchObject({ createdAt: T0 - 9e9 });
  });

  it('queues nothing while Slack is off', async () => {
    await db.query(
      'UPDATE slack_settings SET enabled = false WHERE workspace_id = $1',
      [ws]
    );
    const doc = createBoard([{ id: 'a', title: 'A', assignees: ['u1'] }]);
    await observe(doc, T0);
    setCell(doc, 'a', 'status', statusId('Done'));
    await observe(doc, T0 + MIN);
    expect(await outbox()).toEqual([]);
  });
});

describe('docs that go away', () => {
  const start = async () => {
    const doc = createBoard([{ id: 'a', title: 'A', status: 'To do' }]);
    await observe(doc, T0);
    setCell(doc, 'a', 'status', statusId('Done'));
    await observe(doc, T0 + MIN);
    return doc;
  };

  it('keep their closed cards when deleted', async () => {
    await start();
    await store.docUnavailable(ws, 'd', 'deleted');
    expect(await loadDocs(db, ws)).toMatchObject([{ state: 'deleted' }]);
    expect(await card('a')).toMatchObject({
      deleted: true,
      closedAt: T0 + MIN,
    });
  });

  it('are left out when they became private, and return silently', async () => {
    const doc = await start();
    await store.docUnavailable(ws, 'd', 'hidden');
    expect(await loadDocs(db, ws)).toEqual([]);
    const before = (await outbox()).length;
    setCell(doc, 'a', 'status', statusId('To do'));
    await observe(doc, T0 + 3 * MIN);
    expect(await loadDocs(db, ws)).toHaveLength(1);
    expect(await outbox()).toHaveLength(before);
  });

  it('are deleted when the list of docs follows a moment later', async () => {
    await start();
    await store.docUnavailable(ws, 'd', 'hidden');
    await store.settleDeletedDocs(ws, ['d']);
    expect(await loadDocs(db, ws)).toEqual([]);
    await store.settleDeletedDocs(ws, []);
    expect(await loadDocs(db, ws)).toMatchObject([{ state: 'deleted' }]);
  });

  it('stay hidden when they were private for longer', async () => {
    await start();
    await store.docUnavailable(ws, 'd', 'hidden', Date.now() - 3_600_000);
    await store.settleDeletedDocs(ws, []);
    expect(await loadDocs(db, ws)).toEqual([]);
  });
});

describe('a board with names instead of members', () => {
  const start = async () => {
    const doc = createRealBoard([
      {
        id: 'a',
        title: 'A',
        status: 'Verifying the Fix',
        priority: 'High',
        to: 'Alex SIr',
        progress: 80,
      },
    ]);
    await observe(doc, T0);
    return doc;
  };

  it('is followed like any other', async () => {
    const doc = await start();
    expect(await card('a')).toMatchObject({
      assigneeIds: ['name:Alex SIr'],
      priority: 'High',
      progress: 80,
      statusRank: 2,
    });
    setReal(doc, 'a', { status: 'Done' });
    await observe(doc, T0 + MIN);
    setReal(doc, 'a', { to: 'Robin' });
    await observe(doc, T0 + 2 * MIN);
    expect(await card('a')).toMatchObject({
      closedAt: T0 + MIN,
      closedFrom: 'Verifying the Fix',
      closedAssigneeIds: ['name:Alex SIr'],
    });
    expect((await outbox()).slice(0, 2)).toEqual([
      'user:name:Alex SIr changed a',
      'channel changed a',
    ]);
    // The same after another list of done statuses and back.
    await store.setDoneStatuses(ws, ['Deploying']);
    await store.setDoneStatuses(ws, ['Done']);
    expect(await card('a')).toMatchObject({ closedFrom: 'Verifying the Fix' });
  });

  it('is read again without a message after the update', async () => {
    const doc = await start();
    // As the first version stored it: without assignee, priority and progress.
    await db.query(
      "UPDATE cards SET assignee_ids = '{}', priority = NULL, progress = NULL WHERE workspace_id = $1",
      [ws]
    );
    await db.query(
      'UPDATE docs SET read_again = true, clock = 0 WHERE workspace_id = $1',
      [ws]
    );
    await observe(doc, T0 + MIN);
    expect(await card('a')).toMatchObject({
      assigneeIds: ['name:Alex SIr'],
      priority: 'High',
      progress: 80,
    });
    expect(await outbox()).toEqual([]);
    setReal(doc, 'a', { status: 'Deploying' });
    await observe(doc, T0 + 2 * MIN);
    expect(await outbox()).toHaveLength(2);
  });
});

describe('done statuses', () => {
  it('apply to the past as well', async () => {
    const doc = createBoard([
      { id: 'a', title: 'A', status: 'To do', assignees: ['u1'] },
    ]);
    await observe(doc, T0);
    setCell(doc, 'a', 'status', statusId('In progress'));
    await observe(doc, T0 + MIN);
    setCell(doc, 'a', 'assignee', ['u2']);
    await observe(doc, T0 + 2 * MIN);
    await store.setDoneStatuses(ws, ['In progress']);
    expect(await card('a')).toMatchObject({
      done: true,
      closedAt: T0 + MIN,
      closedAssigneeIds: ['u1'],
    });
    await store.setDoneStatuses(ws, ['Done']);
    expect(await card('a')).toMatchObject({ done: false, closedAt: null });
  });
});

describe('the database', () => {
  it('refuses to change history', async () => {
    await expect(
      db.query("UPDATE card_events SET type = 'created'")
    ).rejects.toThrow(/append-only/);
    await expect(db.query('DELETE FROM card_events')).rejects.toThrow(
      /append-only/
    );
    await expect(db.query('DELETE FROM audit_log')).rejects.toThrow(
      /append-only/
    );
  });

  it('applies each migration once', async () => {
    expect(await migrate(db)).toEqual([]);
  });
});
