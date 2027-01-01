import { signal } from '@preact/signals-core';
import { createORMClient, YjsDBAdapter } from '@toeverything/infra';
import { describe, expect, test } from 'vitest';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';

import { AFFiNE_WORKSPACE_USERDATA_DB_SCHEMA } from '../db/schema';
import { createPersonalViewProvider } from './store';

const Client = createORMClient(AFFiNE_WORKSPACE_USERDATA_DB_SCHEMA);

/** The real `settings` table of one user on one device. */
const device = () => {
  const docs = new Map<string, Doc>();
  const db = new Client(
    new YjsDBAdapter(AFFiNE_WORKSPACE_USERDATA_DB_SCHEMA, {
      getDoc: guid => {
        const doc = docs.get(guid) ?? new Doc({ guid });
        docs.set(guid, doc);
        return doc;
      },
    })
  );
  const available$ = signal(true);
  const records$ = signal<{ key: string; value: unknown }[]>([]);
  db.settings.find$().subscribe(records => {
    records$.value = records;
  });
  const provider = createPersonalViewProvider({
    available$,
    ready$: signal(true),
    records$,
    put: (key, value) => {
      db.settings.create({ key, value });
    },
    remove: key => db.settings.delete(key),
  });
  return { db, doc: docs.get('settings')!, available$, provider };
};

const sync = (a: Doc, b: Doc) => {
  applyUpdate(b, encodeStateAsUpdate(a));
  applyUpdate(a, encodeStateAsUpdate(b));
};
const view = (id: string, name = id) => ({ id, name, mode: 'table' });
const database = { docId: 'doc', blockId: 'db' };

describe('personal view store', () => {
  test('adds, changes, orders and deletes views', () => {
    const { provider } = device();
    const store = provider.open(database);
    expect(provider.open({ ...database })).toBe(store);
    store.save(view('a'));
    store.save(view('b'));
    store.save(view('c'));
    store.save({ ...view('a'), name: 'A', skipped: undefined } as never);
    const names = () => store.views$.value.map(v => v.name);
    expect(names()).toEqual(['A', 'b', 'c']);
    store.reorder(['c', 'a', 'b']);
    expect(names()).toEqual(['c', 'A', 'b']);
    store.delete('a');
    store.save(view('d'));
    expect(names()).toEqual(['c', 'b', 'd']);
  });

  test('keeps databases, documents and other settings apart', () => {
    const { db, provider } = device();
    db.settings.create({
      key: 'templateDoc',
      value: { enablePageTemplate: true },
    });
    const store = provider.open(database);
    store.save(view('a'));
    store.setLastViewId('a');
    for (const other of [
      { docId: 'doc', blockId: 'db2' },
      { docId: 'copy', blockId: 'db' },
    ]) {
      expect(provider.open(other).views$.value).toEqual([]);
      expect(provider.open(other).lastViewId$.value).toBeUndefined();
    }
    expect(db.settings.get('templateDoc')?.value).toEqual({
      enablePageTemplate: true,
    });
  });

  test('follows the user to another device', () => {
    const one = device();
    const two = device();
    const first = one.provider.open(database);
    const second = two.provider.open(database);
    first.save(view('a'));
    first.save(view('b'));
    first.setLastViewId('b');
    sync(one.doc, two.doc);
    expect(second.views$.value.map(v => v.id)).toEqual(['a', 'b']);
    expect(second.lastViewId$.value).toBe('b');

    // edits of different views at the same time are both kept
    first.save(view('a', 'from one'));
    second.save(view('b', 'from two'));
    sync(one.doc, two.doc);
    for (const store of [first, second]) {
      expect(store.views$.value.map(v => v.name)).toEqual([
        'from one',
        'from two',
      ]);
    }
  });

  test('shows and stores nothing while signed out', () => {
    const { db, provider, available$ } = device();
    const store = provider.open(database);
    store.save(view('a'));
    store.setLastViewId('a');
    available$.value = false;
    store.save(view('b'));
    store.delete('a');
    store.setLastViewId('b');
    expect(store.views$.value).toEqual([]);
    expect(store.lastViewId$.value).toBeUndefined();
    expect(db.settings.keys()).toHaveLength(2);
    available$.value = true;
    expect(store.views$.value).toEqual([view('a')]);
  });

  test('ignores records it cannot read', () => {
    const { db, provider } = device();
    const store = provider.open(database);
    for (const [id, value] of Object.entries({
      a: {},
      b: { order: 1, view: null },
      c: { order: 'x', view: view('c') },
      d: { order: 1, view: { id: 'd' } },
    })) {
      db.settings.create({ key: `personalView:doc:db:${id}`, value });
    }
    db.settings.create({ key: 'lastView:doc:db', value: [] });
    expect(store.views$.value).toEqual([]);
    expect(store.lastViewId$.value).toBeUndefined();
  });

  test('does not write the last view again when it is the same', () => {
    const { doc, provider } = device();
    const store = provider.open(database);
    store.setLastViewId('a');
    let updates = 0;
    doc.on('update', () => updates++);
    store.setLastViewId('a');
    expect(updates).toBe(0);
  });
});
