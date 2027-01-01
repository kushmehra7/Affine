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
import type { DataViewDataType } from '@blocksuite/data-view';
import { propertyModelPresets } from '@blocksuite/data-view/property-pure-presets';
import type { KanbanSingleView } from '@blocksuite/data-view/view-presets';
import { Text } from '@blocksuite/store';
import {
  createAutoIncrementIdGenerator,
  TestWorkspace,
} from '@blocksuite/store/test';
import { computed, signal } from '@preact/signals-core';

const extensions = [
  RootBlockSchemaExtension,
  NoteBlockSchemaExtension,
  ParagraphBlockSchemaExtension,
  DatabaseBlockSchemaExtension,
];

export const createDatabase = () => {
  const workspace = new TestWorkspace({
    id: 'test',
    idGenerator: createAutoIncrementIdGenerator(),
  });
  workspace.meta.initialize();
  const doc = workspace.createDoc('doc');
  doc.load();
  const store = doc.getStore({ extensions });
  store.load();
  const root = store.addBlock('affine:page', { title: new Text('Plan') });
  const note = store.addBlock('affine:note', {}, root);
  const db = store.getModelById(
    store.addBlock('affine:database', {}, note)
  ) as DatabaseBlockModel;
  return { store, db };
};

export const createBoard = () => {
  const { store, db } = createDatabase();
  const status = addProperty(
    db,
    'end',
    propertyModelPresets.selectPropertyModelConfig.create('Status', {
      options: ['todo', 'done', 'later'].map(id => ({
        id,
        value: id,
        color: '',
      })),
    })
  );
  const source = new DatabaseBlockDataSource(db);
  const board = source.viewManager.viewGet(
    source.viewManager.viewAdd('kanban')
  ) as KanbanSingleView;

  const stored = () => store.doc.yBlocks.toJSON()[db.id] as Record<string, any>;
  const updates: Uint8Array[] = [];
  store.spaceDoc.on('update', (update: Uint8Array) => updates.push(update));

  return {
    store,
    db,
    status,
    source,
    board,
    stored,
    updates,
    cell: (rowId: string) => stored()['prop:cells'][rowId]?.[status],
    order: (key: string): string[] =>
      stored()['prop:views'][0].groupProperties.find(
        (group: { key: string }) => group.key === key
      )?.manuallyCardSort ?? [],
    /** A card without a time, as older versions of the app write it. */
    oldCard: (value: string) => {
      const row = source.rowAdd('end');
      store.transact(() => {
        db.props.cells[row] = { [status]: { columnId: status, value } };
      });
      return row;
    },
    visible: (key: string, view = board) =>
      view.groupTrait.groupsDataList$.value
        ?.find(group => group.key === key)
        ?.visibleRows.map(row => row.rowId),
    hidden: (key: string, view = board) =>
      view.groupTrait.groupsDataList$.value
        ?.find(group => group.key === key)
        ?.oldRows.map(row => row.rowId),
  };
};

export const createPersonalViews = () => {
  const available$ = signal(true);
  const ready$ = signal(true);
  const all$ = signal<DataViewDataType[]>([]);
  const lastViewId$ = signal<string | undefined>();
  return {
    available$,
    ready$,
    views$: computed(() => (available$.value ? all$.value : [])),
    save: (view: DataViewDataType) => {
      const copy = JSON.parse(JSON.stringify(view));
      all$.value = all$.value.some(v => v.id === view.id)
        ? all$.value.map(v => (v.id === view.id ? copy : v))
        : [...all$.value, copy];
    },
    delete: (id: string) => {
      all$.value = all$.value.filter(v => v.id !== id);
    },
    reorder: (ids: string[]) => {
      all$.value = ids.flatMap(id => all$.value.filter(v => v.id === id));
    },
    lastViewId$,
    setLastViewId: (id: string) => {
      lastViewId$.value = id;
    },
  };
};
