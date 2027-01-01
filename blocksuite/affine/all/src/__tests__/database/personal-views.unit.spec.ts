import { DatabaseBlockDataSource } from '@blocksuite/affine-block-database';
import type { KanbanSingleView } from '@blocksuite/data-view/view-presets';
import { computed } from '@preact/signals-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  createBoard,
  createDatabase,
  createPersonalViews,
} from './board-utils.js';

describe('views only one person sees', () => {
  let b: ReturnType<typeof createBoard>;
  let personal: ReturnType<typeof createPersonalViews>;
  let page: string;
  const pageNow = () => JSON.stringify(b.store.doc.yBlocks.toJSON());
  const get = (id: string) =>
    b.source.viewManager.viewGet(id) as KanbanSingleView;

  beforeEach(() => {
    b = createBoard();
    b.board.addCard('end', 'todo');
    b.board.addCard('end', 'done');
    personal = createPersonalViews();
    b.source = new DatabaseBlockDataSource(b.db, source => {
      source.personalViews = personal;
    });
    b.updates.length = 0;
    page = pageNow();
  });
  afterEach(() => {
    expect(b.source.personalViews).toBe(personal);
    vi.restoreAllMocks();
  });

  test.each([false, true])(
    'can do everything a view can, without a write (readonly: %s)',
    readonly => {
      b.store.readonly = readonly;
      const { viewManager } = b.source;
      const [shared] = viewManager.views$.value;
      const id = viewManager.viewAdd('kanban', true);
      expect(viewManager.views$.value).toEqual([shared, id]);
      expect(viewManager.viewIsPersonal(id)).toBe(true);
      expect(viewManager.currentViewId$.value).toBe(id);

      const view = get(id);
      expect(view.viewSettingsReadonly$.value).toBe(false);
      expect(view.settingsReadonly$.value).toBe(readonly);
      expect(view.readonly$.value).toBe(readonly);
      view.nameSet('Mine');
      view.filterTrait.filterSet({ type: 'group', op: 'or', conditions: [] });
      view.groupTrait.setGroupHide('todo', true);
      view.groupTrait.moveGroupTo('done', 'start');
      view.groupTrait.setHideEmpty(true);
      view.cardFieldHideSet(b.status, true);
      view.propertyGetOrCreate(b.status).move('start');
      expect(get(id).name$.value).toBe('Mine');
      expect(get(id).filter$.value.op).toBe('or');
      expect(get(id).groupTrait.isGroupHidden('todo')).toBe(true);
      expect(get(id).groupBy$.value?.hideEmpty).toBe(true);
      expect(get(id).propertyGetOrCreate(b.status).hide$.value).toBe(true);

      viewManager.viewDuplicate(id);
      const copy = viewManager.currentViewId$.value!;
      expect(copy).not.toBe(id);
      viewManager.moveTo(copy, { before: true, id });
      expect(viewManager.views$.value).toEqual([shared, copy, id]);
      viewManager.viewChangeType(copy, 'table');
      expect(viewManager.viewGet(copy)?.type).toBe('table');
      viewManager.viewDelete(copy);
      const saved = viewManager.viewSaveAsPersonal(shared)!;
      expect(viewManager.views$.value).toEqual([shared, id, saved]);

      expect(b.updates).toEqual([]);
      expect(pageNow()).toBe(page);
    }
  );

  test('a copy is independent of the shared view', () => {
    const { viewManager } = b.source;
    const [shared] = viewManager.views$.value;
    const id = viewManager.viewSaveAsPersonal(shared)!;
    get(shared).nameSet('Renamed');
    get(shared).cardFieldHideSet(b.status, true);
    expect(get(id).name$.value).toBe('Kanban View');
    expect(get(id).propertyGetOrCreate(b.status).hide$.value).toBe(false);
  });

  test('can be published, but only by those who may edit views', () => {
    const { viewManager } = b.source;
    const [shared] = viewManager.views$.value;
    const id = viewManager.viewSaveAsPersonal(shared)!;
    get(id).nameSet('Team board');

    b.store.cardsOnly = true;
    expect(viewManager.viewPublish(id)).toBeUndefined();
    b.store.cardsOnly = false;
    b.store.readonly = true;
    expect(viewManager.viewPublish(id)).toBeUndefined();
    b.store.readonly = false;
    expect(b.updates).toEqual([]);

    const published = viewManager.viewPublish(id)!;
    expect(personal.views$.value).toEqual([]);
    expect(viewManager.views$.value).toEqual([shared, published]);
    expect(viewManager.currentViewId$.value).toBe(published);
    expect(b.stored()['prop:views'][1].name).toBe('Team board');
  });

  test('moving a card changes the card and only my own order', () => {
    const { viewManager } = b.source;
    const id = viewManager.viewAdd('kanban', true);
    const [first, second] = b.source.rows$.value;
    const views = JSON.stringify(b.stored()['prop:views']);
    get(id).groupTrait.moveCardTo(first, 'todo', 'done', {
      before: true,
      id: second,
    });
    expect(b.cell(first).value).toBe('done');
    expect(b.visible('done', get(id))).toEqual([first, second]);
    expect(JSON.stringify(b.stored()['prop:views'])).toBe(views);
  });

  test('a personal board never adds a property to the database', () => {
    const { store, db } = createDatabase();
    const source = new DatabaseBlockDataSource(db, source => {
      source.personalViews = createPersonalViews();
    });
    let updates = 0;
    store.spaceDoc.on('update', () => updates++);
    expect(() => source.viewManager.viewAdd('kanban', true)).toThrow();
    expect(source.viewManager.views$.value).toEqual([]);
    expect(updates).toBe(0);
    source.viewManager.viewAdd('kanban');
    expect(db.props.columns.map(column => column.name)).toEqual(['Status']);
  });

  test('survives deleted properties', () => {
    const { viewManager } = b.source;
    b.source.propertyAdd('end', { type: 'checkbox', name: 'Sent' });
    const id = viewManager.viewAdd('kanban', true);
    get(id).filterTrait.filterSet({
      type: 'group',
      op: 'and',
      conditions: [
        {
          type: 'filter',
          left: { type: 'ref', name: b.status },
          function: 'isNotEmpty',
          args: [],
        },
      ],
    });
    get(id).autoHideSet({ columns: ['done'] });
    const before = JSON.stringify(personal.views$.value);
    b.source.propertyDelete(b.status);
    expect(get(id).groupBy$.value?.columnId).not.toBe(b.status);
    expect(b.visible('false', get(id))).toHaveLength(2);
    expect(get(id).autoHider.config$.value).toBeUndefined();
    // only the list of card fields may be tidied up
    const strip = (json: string) =>
      JSON.parse(json).map(({ columns: _, ...view }: any) => view);
    expect(strip(JSON.stringify(personal.views$.value))).toEqual(strip(before));
  });

  test('disappear after signing out, and the shared view takes over', () => {
    const { viewManager } = b.source;
    const [shared] = viewManager.views$.value;
    const id = viewManager.viewAdd('table', true);
    expect(viewManager.currentViewId$.value).toBe(id);
    personal.available$.value = false;
    expect(viewManager.personalViewsAvailable$.value).toBe(false);
    expect(viewManager.views$.value).toEqual([shared]);
    expect(viewManager.currentViewId$.value).toBe(shared);
    expect(viewManager.viewSaveAsPersonal(shared)).toBeUndefined();
    personal.available$.value = true;
    expect(viewManager.currentViewId$.value).toBe(id);
  });

  test('the last view is restored once and not changed by other devices', () => {
    const id = b.source.viewManager.viewAdd('table', true);
    expect(personal.lastViewId$.value).toBe(id);

    personal.ready$.value = false;
    const { viewManager } = new DatabaseBlockDataSource(b.db, source => {
      source.personalViews = personal;
    });
    const [shared] = viewManager.views$.value;
    expect(viewManager.currentViewId$.value).toBe(shared);
    personal.ready$.value = true;
    expect(viewManager.currentViewId$.value).toBe(id);
    personal.lastViewId$.value = shared;
    expect(viewManager.currentViewId$.value).toBe(id);
  });

  test('reading an old version of the page keeps the chosen fields', async () => {
    const { viewManager } = b.source;
    const ids = [
      viewManager.viewAdd('kanban', true),
      viewManager.viewAdd('table', true),
    ];
    for (const id of ids) {
      get(id).propertyGetOrCreate(b.status).hideSet(true);
    }
    await Promise.resolve();
    const before = JSON.stringify(personal.views$.value);
    // as if the property did not exist yet
    b.source.propertyDelete(b.status);
    b.store.readonly = true;
    for (const id of ids) get(id);
    await Promise.resolve();
    expect(JSON.stringify(personal.views$.value)).toBe(before);

    // a field that the view does not list yet can still be moved
    const [board] = ids;
    get(board).dataUpdate(() => ({ columns: [] }));
    const last = get(board).propertiesRaw$.value.at(-1)!;
    last.move('start');
    expect(get(board).propertiesRaw$.value[0].id).toBe(last.id);
  });

  test('views of an unknown kind are left out', () => {
    personal.save({ id: 'x', name: 'New', mode: 'gantt' });
    expect(b.source.viewManager.views$.value).toHaveLength(1);
  });

  test('can be created while the views are computed', () => {
    const id = b.source.viewManager.viewAdd('kanban', true);
    b.source.propertyAdd('end', { type: 'checkbox', name: 'Sent' });
    const columns$ = computed(() =>
      b.source.viewDataList$.value.map(
        view => get(view.id).propertiesRaw$.value.length
      )
    );
    expect(columns$.value).toEqual([columns$.value[0], columns$.value[0]]);
    expect(get(id)).toBeDefined();
  });
});
