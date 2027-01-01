import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { ViewOnly } from '../../src/access/view-only.js';
import {
  type AffineApi,
  type DocAccess,
  type DocRole,
} from '../../src/affine/api.js';
import { type Database, ensureWorkspace } from '../../src/db/index.js';
import { silentLogger } from '../../src/log.js';
import { freshDatabase } from '../helpers/db.js';

const WS = 'ws';
const owner = { userId: 'owner', auth: { cookie: 'x' } };
let db: Database;
let docs: Map<string, DocAccess>;
/** Docs AFFiNE refuses to change. */
let refused: Set<string>;
let viewOnly: ViewOnly;

const roleOf = (docId: string) =>
  docs.get(docId)!.grants.find(({ userId }) => userId === 'u1')?.role;
const add = (
  prefix: string,
  count: number,
  role?: DocRole,
  defaultRole: DocRole = 'Manager'
) => {
  for (let i = 0; i < count; i++) {
    docs.set(`${prefix}${String(i).padStart(3, '0')}`, {
      defaultRole,
      grants: role ? [{ userId: 'u1', role }] : [],
    });
  }
};

beforeAll(async () => {
  db = await freshDatabase();
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.query('TRUNCATE workspaces CASCADE');
  await ensureWorkspace(db, WS);
  docs = new Map();
  refused = new Set();
  const change = (docId: string, role?: DocRole) => {
    if (refused.has(docId)) throw new Error('refused');
    const access = docs.get(docId)!;
    access.grants = role ? [{ userId: 'u1', role }] : [];
  };
  const api = {
    // Not sorted: AFFiNE lists docs by date.
    allDocIds: async () => [...docs.keys()].reverse(),
    docAccess: async (_auth: unknown, _ws: string, docId: string) =>
      docs.get(docId)!,
    setDocRole: async (
      _auth: unknown,
      input: { docId: string; role: DocRole }
    ) => change(input.docId, input.role),
    revokeDocRole: async (_auth: unknown, input: { docId: string }) =>
      change(input.docId),
  };
  viewOnly = new ViewOnly(db, api as unknown as AffineApi, silentLogger);
});

type Step = Awaited<ReturnType<ViewOnly['apply']>>;
const all = async (call: (after?: string) => Promise<Step>) => {
  const steps: Step[] = [];
  let after: string | undefined;
  do {
    const step = await call(after);
    steps.push(step);
    after = step.next ?? undefined;
  } while (after !== undefined && steps.length < 20);
  return steps;
};

it('gets past any number of docs that cannot be changed', async () => {
  add('a-own', 90, 'Owner');
  add('b-private', 90, undefined, 'None');
  add('c-fail', 90);
  add('z-open', 30);
  for (const id of docs.keys()) if (id.startsWith('c-')) refused.add(id);

  const steps = await all(after => viewOnly.apply(owner, WS, 'u1', { after }));
  expect(steps.map(({ remaining }) => remaining)).toEqual([100, 0]);
  expect(steps.at(-1)!.next).toBeNull();
  const sum = (pick: (step: Step) => number) =>
    steps.reduce((n, step) => n + pick(step), 0);
  expect(sum(({ changed }) => changed)).toBe(30);
  expect(sum(({ skipped }) => skipped.own)).toBe(90);
  expect(sum(({ skipped }) => skipped.notEditable)).toBe(90);
  expect(sum(({ skipped }) => skipped.failed)).toBe(90);
  expect(roleOf('z-open029')).toBe('Reader');
  // A private doc must not be opened by this.
  expect(roleOf('b-private000')).toBeUndefined();
});

it('says why a doc was skipped', async () => {
  add('own', 1, 'Owner');
  add('reader', 1, 'Reader');
  add('commenter', 1, 'Commenter');
  add('private', 1, undefined, 'None');
  add('open', 1);
  expect(await viewOnly.apply(owner, WS, 'u1')).toMatchObject({
    changed: 1,
    alreadyDone: 3,
    ownDocs: ['own000'],
    skipped: {
      own: 1,
      alreadyViewOnly: 1,
      notEditable: 2,
      failed: 0,
      changedSince: 0,
    },
    remaining: 0,
    next: null,
  });
  // The second time the changed doc is view-only already.
  expect((await viewOnly.apply(owner, WS, 'u1')).skipped.alreadyViewOnly).toBe(
    2
  );
});

it('gets past docs that cannot be given back', async () => {
  add('a', 210);
  add('z', 5, 'Editor');
  await all(after => viewOnly.apply(owner, WS, 'u1', { after }));
  for (const id of docs.keys()) if (id.startsWith('a')) refused.add(id);
  const steps = await all(after => viewOnly.undo(owner, WS, 'u1', { after }));
  expect(steps).toHaveLength(2);
  expect(steps[1]).toMatchObject({ changed: 5, next: null, remaining: 0 });
  expect(roleOf('z004')).toBe('Editor');
  // What failed is still known and can be tried again.
  refused.clear();
  await all(after => viewOnly.undo(owner, WS, 'u1', { after }));
  expect(roleOf('a000')).toBeUndefined();
  expect(await viewOnly.people(WS)).toEqual([]);
});

it('lists who was made view-only', async () => {
  add('d', 3);
  await viewOnly.apply(owner, WS, 'u1');
  await viewOnly.apply(owner, WS, 'u2', { docIds: ['d000'] });
  expect(await viewOnly.people(WS)).toEqual([
    { userId: 'u1', docs: 3 },
    { userId: 'u2', docs: 1 },
  ]);
  expect(await viewOnly.people('other')).toEqual([]);
});
