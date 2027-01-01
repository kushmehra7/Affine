import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { AffineError } from '../../src/affine/api.js';
import { readBoards } from '../../src/board/read.js';
import { type Loaded, ProtectedGuard } from '../../src/cards/guard.js';
import { storedColumns } from '../../src/cards/protected.js';
import { fileRequest } from '../../src/cards/store.js';
import { type Database, ensureWorkspace } from '../../src/db/index.js';
import { silentLogger } from '../../src/log.js';
import { TrackerStore } from '../../src/tracker/store.js';
import { createBoard, putCard, setCell, statusId } from '../helpers/board.js';
import { freshDatabase } from '../helpers/db.js';

const ZONE = 'Asia/Kolkata';
const T0 = Date.parse('2027-01-10T06:00:00Z');
const DAY = 86_400_000;
const MEMBERS = ['mira', 'asha', 'ravi', 'owner'].map(id => ({
  id,
  name: id,
  email: null,
  avatarUrl: null,
  role: id === 'owner' ? ('Owner' as const) : ('Collaborator' as const),
}));

let db: Database;
let store: TrackerStore;
let ws: string;
let doc: Y.Doc;
let clock: number;
let count = 0;
let pushes: number;
let botMayEdit: boolean;
/** Runs between the first look at a board and the one before writing. */
let meanwhile: (() => void) | undefined;

beforeAll(async () => {
  db = await freshDatabase();
  store = new TrackerStore(db);
});
afterAll(() => db.close());
beforeEach(async () => {
  ws = `cards-${++count}`;
  clock = T0;
  pushes = 0;
  botMayEdit = true;
  meanwhile = undefined;
  await ensureWorkspace(db, ws);
  await db.query(
    'INSERT INTO slack_settings (workspace_id, enabled) VALUES ($1, true)',
    [ws]
  );
  doc = createBoard([
    { id: 'a', title: 'A', status: 'To do', due: T0, createdBy: 'mira' },
    { id: 'b', title: 'B', status: 'To do', createdBy: 'gone' },
  ]);
});

/** One look of the watcher, with what AFFiNE said about the editors. */
async function look(editorIds: string[]) {
  const read = (from: Y.Doc) => readBoards(from, ZONE);
  const load = async (): Promise<Loaded> => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    return { doc: copy, boards: read(copy), clock, editorIds };
  };
  clock += 60_000;
  const guard = new ProtectedGuard({
    db,
    log: silentLogger,
    access: { people: async () => [] },
    members: async () => MEMBERS,
  });
  const { boards } = await guard.check(
    ws,
    'd',
    ZONE,
    await load(),
    async () => {
      meanwhile?.();
      return load();
    },
    async update => {
      if (!botMayEdit) throw new AffineError('DOC_ACTION_DENIED', 403, 'no');
      pushes++;
      Y.applyUpdate(doc, update);
    },
    read
  );
  await store.record(
    ws,
    {
      docId: 'd',
      storageId: 'd',
      title: 'Doc',
      trashed: false,
      createdAt: null,
      clock,
      access: { defaultRole: 'Manager', grants: [] },
      editorIds,
      boards: boards.map(board => ({
        id: board.id,
        title: board.title,
        statuses: board.statusColumn.options.map(({ name }) => name),
        assigneeNames: board.assigneeNames,
        columns: storedColumns(board),
      })),
      cards: boards.flatMap(({ cards }) => cards),
    },
    clock
  );
}
const due = (cardId = 'a') =>
  readBoards(doc, ZONE)[0]!.cards.find(({ id }) => id === cardId)!.due;
const requests = async () =>
  (
    await db.query(
      'SELECT * FROM change_requests WHERE workspace_id = $1 ORDER BY requested_at',
      [ws]
    )
  ).rows;
const events = async () =>
  (
    await db.query(
      "SELECT * FROM card_events WHERE workspace_id = $1 AND type <> 'baseline' ORDER BY id",
      [ws]
    )
  ).rows;

describe('protected fields', () => {
  it('are put back once and become a request', async () => {
    await look([]);
    setCell(doc, 'a', 'due', T0 + DAY);
    await look(['asha']);
    expect(due()).toBe(T0);
    expect(await requests()).toMatchObject([
      {
        requested_by: 'asha',
        state: 'pending',
        in_place: false,
        from_value: T0,
        to_value: T0 + DAY,
        from_text: '10 Jan 2027',
        to_text: '11 Jan 2027',
      },
    ]);
    // The bot's own change does not start anything again.
    await look([]);
    await look(['asha']);
    expect(pushes).toBe(1);
    expect(await requests()).toHaveLength(1);
    expect(await events()).toEqual([]);
    const { rows } = await db.query(
      'SELECT target, kind FROM outbox WHERE workspace_id = $1',
      [ws]
    );
    expect(rows).toEqual([{ target: 'user:mira', kind: 'request' }]);
  });

  it('may be changed by the creator', async () => {
    await look([]);
    setCell(doc, 'a', 'due', T0 + DAY);
    await look(['mira']);
    expect(due()).toBe(T0 + DAY);
    setCell(doc, 'a', 'due', T0 + 2 * DAY);
    // Both worked on the board: nobody is blamed.
    await look(['asha', 'mira']);
    expect(due()).toBe(T0 + 2 * DAY);
    expect(await requests()).toEqual([]);
    expect((await events()).map(row => row.actor_ids)).toEqual([
      ['mira'],
      ['asha', 'mira'],
    ]);
  });

  it('stay as they are when nobody knows who it was', async () => {
    await look([]);
    setCell(doc, 'a', 'due', T0 + DAY);
    await look([]);
    expect(due()).toBe(T0 + DAY);
    expect((await events())[0]).toMatchObject({ actor_ids: [] });
    // From here on the new value is the accepted one.
    setCell(doc, 'a', 'due', T0 + 5 * DAY);
    await look(['asha']);
    expect(due()).toBe(T0 + DAY);
  });

  it('also protect an empty date, with the owner for a creator who left', async () => {
    await look([]);
    setCell(doc, 'b', 'due', T0);
    await look(['asha']);
    expect(due('b')).toBeNull();
    expect(await requests()).toHaveLength(1);
    setCell(doc, 'b', 'due', T0);
    await look(['owner']);
    expect(due('b')).toBe(T0);
  });

  it('leave new cards alone, and the rest of an edit', async () => {
    await look([]);
    putCard(doc, {
      id: 'n',
      title: 'N',
      status: 'To do',
      due: T0,
      createdBy: 'asha',
    });
    setCell(doc, 'a', 'due', T0 + DAY);
    setCell(doc, 'a', 'status', statusId('Done'));
    await look(['asha']);
    expect(due('n')).toBe(T0);
    expect(due()).toBe(T0);
    expect(
      (await events()).map(({ card_id, type, changes }) => [
        card_id,
        type,
        changes.map((change: any) => change.field),
      ])
    ).toEqual([
      ['a', 'changed', ['Status']],
      ['n', 'created', []],
    ]);
  });

  it('are not put back over a newer value', async () => {
    await look([]);
    setCell(doc, 'a', 'due', T0 + DAY);
    meanwhile = () => setCell(doc, 'a', 'due', T0);
    await look(['asha']);
    expect(pushes).toBe(0);
    expect(await requests()).toEqual([]);
  });

  it('are asked for even if the bot may not edit', async () => {
    botMayEdit = false;
    await look([]);
    setCell(doc, 'a', 'due', T0 + DAY);
    await look(['asha']);
    await look(['asha']);
    expect(due()).toBe(T0 + DAY);
    expect(await requests()).toMatchObject([
      { state: 'pending', in_place: true },
    ]);
  });

  it('follow the board when the column is converted or removed', async () => {
    await look([]);
    const columns = (doc.getMap('blocks').get('board') as Y.Map<any>).get(
      'prop:columns'
    ) as Y.Array<Y.Map<any>>;
    columns.get(2).set('type', 'rich-text');
    setCell(doc, 'a', 'due', new Y.Text('soon'));
    await look(['asha']);
    columns.delete(2, 1);
    await look(['asha']);
    expect(pushes).toBe(0);
    expect(await requests()).toEqual([]);
    expect(
      (await events()).filter(row =>
        row.changes.some((change: any) => change.kind === 'text')
      )
    ).toEqual([]);
  });

  it('start with the values that are there when a field is added', async () => {
    await look([]);
    await db.query(
      "UPDATE workspaces SET protected_names = '{Priority}' WHERE workspace_id = $1",
      [ws]
    );
    await db.query(
      'UPDATE docs SET read_again = true WHERE workspace_id = $1',
      [ws]
    );
    setCell(doc, 'a', 'priority', 'priority-low');
    await look(['asha']);
    expect(pushes).toBe(0);
    setCell(doc, 'a', 'priority', 'priority-high');
    await look(['asha']);
    expect(pushes).toBe(1);
    expect(await requests()).toMatchObject([
      { field: 'Priority', from_text: 'Low', to_text: 'High' },
    ]);
  });
});

describe('history', () => {
  it('notes other fields without counting them as progress', async () => {
    await look([]);
    setCell(doc, 'a', 'priority', 'priority-high');
    await look(['asha']);
    await look(['asha']);
    expect(await events()).toMatchObject([
      {
        type: 'changed',
        actor_ids: ['asha'],
        changes: [{ field: 'Priority', kind: 'text', from: null, to: 'High' }],
        snapshot: { title: 'A', fields: { Priority: 'High' } },
      },
    ]);
    await store.setDoneStatuses(ws, ['To do']);
    const { rows } = await db.query(
      'SELECT done, closed_at FROM cards WHERE workspace_id = $1',
      [ws]
    );
    expect(rows).toEqual([
      { done: true, closed_at: null },
      { done: true, closed_at: null },
    ]);
  });

  it('keeps the first creator', async () => {
    await look([]);
    (doc.getMap('blocks').get('a') as Y.Map<any>).set(
      'prop:meta:createdBy',
      'asha'
    );
    setCell(doc, 'a', 'due', T0 + DAY);
    await look(['asha']);
    expect(due()).toBe(T0);
    const { rows } = await db.query(
      "SELECT created_by FROM cards WHERE workspace_id = $1 AND card_id = 'a'",
      [ws]
    );
    expect(rows[0]!.created_by).toBe('mira');
  });
});

it('one person has one open request per field', async () => {
  await look([]);
  const column = storedColumns(readBoards(doc, ZONE)[0]!).find(
    ({ role }) => role === 'due'
  );
  const file = (to: number, requestedBy = 'asha') =>
    fileRequest(db, {
      workspaceId: ws,
      docId: 'd',
      cardId: 'a',
      boardId: 'board',
      cardTitle: 'A',
      column: column!,
      from: T0,
      to,
      fromText: null,
      toText: null,
      requestedBy,
      reason: null,
      deciderIds: ['mira'],
    });
  await Promise.all([file(1), file(1), file(2), file(1, 'ravi')]);
  const pending = (await requests()).filter(row => row.state === 'pending');
  expect(pending.map(row => row.requested_by).sort()).toEqual(['asha', 'ravi']);
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM outbox WHERE workspace_id = $1 AND state = 'pending'",
    [ws]
  );
  expect(rows[0]!.n).toBe(2);
});
