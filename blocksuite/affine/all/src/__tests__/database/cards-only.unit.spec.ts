import {
  addProperty,
  DatabaseBlockDataSource,
} from '@blocksuite/affine-block-database';
import {
  type DatabaseBlockModel,
  DatabaseBlockSchemaExtension,
  NoteBlockSchemaExtension,
  ParagraphBlockSchemaExtension,
  RootBlockSchemaExtension,
} from '@blocksuite/affine-model';
import { propertyModelPresets } from '@blocksuite/data-view/property-pure-presets';
import type { KanbanSingleView } from '@blocksuite/data-view/view-presets';
import { type Store, Text } from '@blocksuite/store';
import {
  createAutoIncrementIdGenerator,
  TestWorkspace,
} from '@blocksuite/store/test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const extensions = [
  RootBlockSchemaExtension,
  NoteBlockSchemaExtension,
  ParagraphBlockSchemaExtension,
  DatabaseBlockSchemaExtension,
];

const options = [
  { id: 'todo', value: 'Todo', color: '' },
  { id: 'done', value: 'Done', color: '' },
  { id: 'later', value: 'Later', color: '' },
];

describe('a store in which only cards may be edited', () => {
  let store: Store;
  let db: DatabaseBlockModel;
  let source: DatabaseBlockDataSource;
  let kanban: KanbanSingleView;
  let status: string;
  let intro: string;
  let updates: Uint8Array[];

  /** Everything but the cards, as it is stored. */
  const settings = () => {
    const blocks = store.doc.yBlocks.toJSON() as Record<string, any>;
    const database = blocks[db.id];
    return JSON.stringify([
      database['prop:title'],
      database['prop:columns'],
      database['prop:views'].map(
        ({ groupProperties: _, ...view }: any) => view
      ),
      blocks[store.root!.id],
      blocks[intro],
    ]);
  };
  const groups = () =>
    store.doc.yBlocks.toJSON()[db.id]['prop:views'][0].groupProperties as {
      key: string;
      manuallyCardSort: string[];
    }[];
  const orderOf = (key: string) =>
    groups().find(group => group.key === key)?.manuallyCardSort;

  beforeEach(() => {
    const collection = new TestWorkspace({
      id: 'test',
      idGenerator: createAutoIncrementIdGenerator(),
    });
    collection.meta.initialize();
    const doc = collection.createDoc('doc');
    doc.load();
    store = doc.getStore({ extensions });
    store.load();
    const root = store.addBlock('affine:page', { title: new Text('Plan') });
    const note = store.addBlock('affine:note', {}, root);
    intro = store.addBlock('affine:paragraph', { text: new Text('Hi') }, note);
    const id = store.addBlock('affine:database', {}, note);
    db = store.getModelById(id) as DatabaseBlockModel;
    status = addProperty(
      db,
      'end',
      propertyModelPresets.selectPropertyModelConfig.create('Status', {
        options,
      })
    );
    source = new DatabaseBlockDataSource(db);
    const viewId = source.viewManager.viewAdd('kanban');
    kanban = source.viewManager.viewGet(viewId) as KanbanSingleView;
    for (const value of ['todo', 'todo', 'done']) {
      const row = source.rowAdd('end');
      source.cellValueChange(row, status, value);
    }

    store.cardsOnly = true;
    updates = [];
    store.spaceDoc.on('update', (update: Uint8Array) => {
      updates.push(update);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('is readonly for the page and editable for boards', () => {
    expect(store.readonly).toBe(true);
    expect(store.readonly$.value).toBe(true);
    expect(source.readonly$.value).toBe(false);
    expect(source.settingsReadonly$.value).toBe(true);
    expect(kanban.readonly$.value).toBe(false);
    expect(kanban.settingsReadonly$.value).toBe(true);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => store.addBlock('affine:paragraph', {}, db.id)).toThrow();
    store.deleteBlock(intro);
    store.updateBlock(intro, { text: new Text('x') });
    store.moveBlocks([store.getModelById(intro)!], db);
    expect(updates).toEqual([]);

    // the reader mode of the page also covers boards
    store.readonly = true;
    expect(source.readonly$.value).toBe(true);
    store.readonly = false;
    expect(store.readonly).toBe(true);
    store.cardsOnly = false;
    expect(store.readonly).toBe(false);
    expect(source.settingsReadonly$.value).toBe(false);
  });

  test('adds, edits, moves and deletes cards', () => {
    const before = settings();
    const [first, second, third] = source.rows$.value;

    const added = kanban.addCard('end', 'done');
    expect(source.cellValueGet(added, status)).toBe('done');
    store.getModelById(added)!.text!.insert('Task', 0);
    source.cellValueChange(first, status, 'later');
    source.rowMove(third, 'start');
    expect(source.rows$.value).toEqual([third, first, second, added]);
    source.rowDelete([second]);
    expect(source.rows$.value).toEqual([third, first, added]);

    expect(updates.length).toBeGreaterThan(4);
    expect(settings()).toBe(before);
  });

  test('stores the order of moved cards and nothing else of the view', () => {
    const before = settings();
    const [first, , third] = source.rows$.value;
    kanban.groupTrait.moveCardTo(first, 'todo', 'done', 'end');
    expect(source.cellValueGet(first, status)).toBe('done');
    expect(orderOf('done')).toEqual([third, first]);
    const keys = groups().map(group => group.key);
    expect(new Set(keys).size).toBe(keys.length);

    const views = store.doc.yBlocks.get(db.id)!.get('prop:views');
    kanban.groupTrait.moveCardTo(first, 'done', 'done', {
      before: true,
      id: third,
    });
    expect(orderOf('done')).toEqual([first, third]);
    expect(groups().map(group => group.key)).toEqual(keys);
    // not written again as a whole, that would undo changes of other people
    expect(store.doc.yBlocks.get(db.id)!.get('prop:views')).toBe(views);
    expect(settings()).toBe(before);
  });

  test('ignores changes of properties and views', () => {
    const before = JSON.stringify(store.doc.yBlocks.toJSON());
    const property = kanban.propertyGetOrCreate(status);
    const viewId = kanban.id;

    source.propertyAdd('end', { type: 'number' });
    property.nameSet('x');
    property.dataUpdate(() => ({ options: [] }));
    property.typeSet?.('number');
    property.duplicate?.();
    property.delete?.();
    property.hideSet(true);
    property.move('start');
    kanban.nameSet('x');
    kanban.filterTrait.filterSet({ type: 'group', op: 'or', conditions: [] });
    kanban.groupTrait.changeGroup(undefined);
    kanban.groupTrait.setHideEmpty(true);
    kanban.groupTrait.setGroupHide('todo', true);
    kanban.groupTrait.moveGroupTo('done', 'start');
    source.viewDataMoveTo(viewId, 'end');
    source.viewDataDuplicate(viewId);
    source.viewManager.viewChangeType(viewId, 'table');
    source.viewDataAdd({ id: 'v', name: 'v', mode: 'table' });
    source.viewDataDelete(viewId);

    expect(JSON.stringify(store.doc.yBlocks.toJSON())).toBe(before);
    expect(updates).toEqual([]);
  });

  test('pasted text picks an option but does not create one', () => {
    const property = kanban.propertyGetOrCreate(status);
    const [row] = source.rows$.value;
    property.valueSetFromString(row, 'Later');
    expect(source.cellValueGet(row, status)).toBe('later');
    property.valueSetFromString(row, 'Brand new');
    expect(source.cellValueGet(row, status)).toBe('later');
    property.valueSetFromString(row, '');
    expect(source.cellValueGet(row, status)).toBe(null);
    expect(property.data$.value.options).toHaveLength(3);
  });

  test('undo covers card edits made since the restriction', () => {
    expect(store.canUndo).toBe(false);
    const before = settings();
    const rows = source.rows$.value;
    source.rowDelete([rows[0]]);
    expect(source.rows$.value).toHaveLength(2);
    expect(store.canUndo).toBe(true);
    store.undo();
    expect(source.rows$.value).toEqual(rows);
    expect(source.cellValueGet(rows[0], status)).toBe('todo');
    store.redo();
    expect(source.rows$.value).toHaveLength(2);
    expect(settings()).toBe(before);
  });

  test('undo of the first move keeps the groups of the view', () => {
    expect(groups()).toEqual([]);
    const [first, , third] = source.rows$.value;
    store.captureSync();
    kanban.groupTrait.moveCardTo(first, 'todo', 'done', 'end');
    const keys = groups().map(group => group.key);
    expect(orderOf('done')).toEqual([third, first]);

    store.captureSync();
    store.undo();
    expect(source.cellValueGet(first, status)).toBe('todo');
    expect(orderOf('done')).toEqual([]);
    expect(groups().map(group => group.key)).toEqual(keys);

    store.redo();
    expect(source.cellValueGet(first, status)).toBe('done');
    expect(orderOf('done')).toEqual([third, first]);
  });
});
