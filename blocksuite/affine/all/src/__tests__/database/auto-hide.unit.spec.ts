import {
  addProperty,
  DatabaseBlockDataSource,
} from '@blocksuite/affine-block-database';
import { propertyModelPresets } from '@blocksuite/data-view/property-pure-presets';
import type { KanbanSingleView } from '@blocksuite/data-view/view-presets';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';

import { createBoard, createPersonalViews } from './board-utils.js';

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2027, 0, 1);

describe('the time a card entered its column', () => {
  let b: ReturnType<typeof createBoard>;

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    b = createBoard();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('is written with the value, in one transaction, by every path', () => {
    const { board, source, status, cell, updates } = b;
    const added = board.addCard('end', 'todo');
    expect(cell(added).enteredAt).toEqual({ todo: START });

    const paths: [string, () => void][] = [
      ['done', () => source.cellValueChange(added, status, 'done')],
      ['todo', () => board.cellGetOrCreate(added, status).jsonValueSet('todo')],
      [
        'later',
        () =>
          board.propertyGetOrCreate(status).valueSetFromString(added, 'later'),
      ],
      ['done', () => board.groupTrait.updateValue([added], 'done')],
      ['todo', () => board.groupTrait.moveCardTo(added, 'done', 'todo', 'end')],
    ];
    for (const [value, run] of paths) {
      vi.advanceTimersByTime(HOUR);
      updates.length = 0;
      const seen: unknown[] = [];
      const listen = () => seen.push(cell(added));
      b.store.spaceDoc.on('update', listen);
      run();
      b.store.spaceDoc.off('update', listen);
      const expected = {
        columnId: status,
        value,
        enteredAt: { [value]: Date.now() },
      };
      // Nobody ever sees the new value without its time.
      for (const state of seen as { value: string }[]) {
        if (state.value === value) expect(state).toEqual(expected);
      }
      expect(cell(added)).toEqual(expected);
    }
  });

  test('is kept when the same value is set again and dropped when cleared', () => {
    const { board, source, status, cell } = b;
    const row = board.addCard('end', 'todo');
    vi.advanceTimersByTime(HOUR);
    source.cellValueChange(row, status, 'todo');
    expect(cell(row).enteredAt).toEqual({ todo: START });
    source.cellValueChange(row, status, null);
    expect(cell(row)).toEqual({ columnId: status, value: null });
  });

  test('is kept per option of a multi-select', () => {
    const { source, db, board, stored } = b;
    const tags = addProperty(
      db,
      'end',
      propertyModelPresets.multiSelectPropertyModelConfig.create('Tags', {
        options: [],
      })
    );
    const row = board.addCard('end', 'todo');
    source.cellValueChange(row, tags, ['a']);
    vi.advanceTimersByTime(HOUR);
    source.cellValueChange(row, tags, ['a', 'b']);
    const cell = () => stored()['prop:cells'][row][tags];
    expect(cell().enteredAt).toEqual({ a: START, b: START + HOUR });
    source.cellValueChange(row, tags, ['b']);
    expect(cell().enteredAt).toEqual({ b: START + HOUR });

    const copy = source.propertyDuplicate(tags)!;
    expect(stored()['prop:cells'][row][copy]).toEqual({
      columnId: copy,
      value: ['b'],
      enteredAt: { b: START + HOUR },
    });
  });

  test('is not written for other properties', () => {
    const { source, db, board, stored } = b;
    const number = addProperty(
      db,
      'end',
      propertyModelPresets.numberPropertyModelConfig.create('Number')
    );
    const row = board.addCard('end', 'todo');
    source.cellValueChange(row, number, 3);
    expect(stored()['prop:cells'][row][number]).toEqual({
      columnId: number,
      value: 3,
    });
  });

  test('follows undo and redo', () => {
    const { store, source, status, board, cell } = b;
    const row = board.addCard('end', 'todo');
    store.captureSync();
    vi.advanceTimersByTime(HOUR);
    store.captureSync();
    source.cellValueChange(row, status, 'done');
    store.undo();
    expect(cell(row)).toMatchObject({
      value: 'todo',
      enteredAt: { todo: START },
    });
    store.redo();
    expect(cell(row)).toMatchObject({
      value: 'done',
      enteredAt: { done: START + HOUR },
    });
  });

  test('is part of a copied database', () => {
    const { store, db, board, cell } = b;
    const row = board.addCard('end', 'done');
    const snapshot = store.getTransformer().blockToSnapshot(db)!;
    const cells = snapshot.props.cells as Record<string, any>;
    expect(cells[row][b.status]).toEqual(cell(row));
  });

  test('is unknown after an older client moved the card', () => {
    const { store, db, source, status, board } = b;
    const row = board.addCard('end', 'todo');
    store.transact(() => {
      db.props.cells[row][status] = { columnId: status, value: 'done' };
    });
    expect(source.cellEnteredAtGet(row, status, 'done')).toBeUndefined();
    expect(source.cellEnteredAtGet(row, status, 'todo')).toBeUndefined();
  });
});

describe('hiding old cards of a board', () => {
  let b: ReturnType<typeof createBoard>;
  let stop: (() => void) | undefined;
  const start = (view = b.board) => {
    stop = view.autoHider.start(() => 1000);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    b = createBoard();
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
  });

  test('is off for boards without the setting, which are not written', () => {
    b.oldCard('done');
    b.board.addCard('end', 'done');
    expect(b.stored()['prop:views'][0]).not.toHaveProperty('autoHide');
    b.updates.length = 0;
    start();
    vi.advanceTimersByTime(30 * HOUR);
    expect(b.visible('done')).toHaveLength(2);
    expect(b.hidden('done')).toEqual([]);
    expect(b.updates).toEqual([]);
  });

  test('hides a card while the page stays open, only in chosen columns', () => {
    const done = b.board.addCard('end', 'done');
    const todo = b.board.addCard('end', 'todo');
    b.board.autoHideSet({ columns: ['done'] });
    start();
    vi.advanceTimersByTime(23 * HOUR);
    expect(b.visible('done')).toEqual([done]);
    vi.advanceTimersByTime(HOUR + 60_000);
    expect(b.visible('done')).toEqual([]);
    expect(b.hidden('done')).toEqual([done]);
    expect(b.visible('todo')).toEqual([todo]);
    // still there for everything else
    expect(b.source.rows$.value).toEqual([done, todo]);

    b.source.cellValueChange(done, b.status, 'todo');
    expect(b.visible('todo')).toContain(done);
    b.source.cellValueChange(done, b.status, 'done');
    expect(b.visible('done')).toEqual([done]);
  });

  test('the column stays and its cards can be shown, without a write', () => {
    const done = b.board.addCard('end', 'done');
    b.board.autoHideSet({ columns: ['done'], hours: 1 });
    b.board.groupTrait.setHideEmpty(true);
    vi.advanceTimersByTime(2 * HOUR);
    start();
    expect(b.visible('done')).toEqual([]);
    b.updates.length = 0;
    b.board.groupTrait.setOldRowsShown('done', true);
    expect(b.visible('done')).toEqual([done]);
    expect(b.hidden('done')).toEqual([done]);
    b.board.groupTrait.setOldRowsShown('done', false);
    expect(b.visible('done')).toEqual([]);
    expect(b.updates).toEqual([]);
  });

  test('a search finds hidden cards', () => {
    const done = b.board.addCard('end', 'done');
    b.store.getModelById(done)!.text!.insert('Needle', 0);
    b.board.autoHideSet({ columns: ['done'], hours: 1 });
    vi.advanceTimersByTime(2 * HOUR);
    start();
    expect(b.visible('done')).toEqual([]);
    b.board.setSearch('needle');
    expect(b.visible('done')).toEqual([done]);
  });

  test('dropping a card keeps the order of hidden cards', () => {
    const { board } = b;
    const old = [1, 2, 3].map(() => board.addCard('end', 'done'));
    board.groupTrait.moveCardTo(old[2], 'done', 'done', 'start');
    expect(b.order('done')).toEqual([old[2], old[0], old[1]]);
    board.autoHideSet({ columns: ['done'], hours: 1 });
    vi.advanceTimersByTime(2 * HOUR);
    start();
    const fresh = board.addCard('end', 'done');
    const moved = board.addCard('end', 'todo');
    expect(b.visible('done')).toEqual([fresh]);

    board.groupTrait.moveCardTo(moved, 'todo', 'done', {
      before: true,
      id: fresh,
    });
    expect(b.visible('done')).toEqual([moved, fresh]);
    expect(b.order('done')).toEqual([old[2], old[0], old[1], moved, fresh]);

    board.groupTrait.moveCardTo(moved, 'done', 'done', 'end');
    expect(b.visible('done')).toEqual([fresh, moved]);
    expect(b.order('done')).toEqual([old[2], old[0], old[1], fresh, moved]);

    // hiding itself never writes an order
    vi.advanceTimersByTime(2 * HOUR);
    expect(b.visible('done')).toEqual([]);
    expect(b.order('done')).toEqual([old[2], old[0], old[1], fresh, moved]);
  });

  test('keeps the card that is being edited', () => {
    const done = b.board.addCard('end', 'done');
    b.board.autoHideSet({ columns: ['done'], hours: 1 });
    start();
    expect(b.visible('done')).toEqual([done]);
    b.board.lockRows(true);
    vi.advanceTimersByTime(2 * HOUR);
    expect(b.visible('done')).toEqual([done]);
    b.board.lockRows(false);
    expect(b.visible('done')).toEqual([]);
  });

  test('starts the clock of old cards once, for all of them together', () => {
    const rows = [1, 2, 3].map(() => b.oldCard('done'));
    const elsewhere = b.oldCard('todo');
    b.board.autoHideSet({ columns: ['done'] });
    b.updates.length = 0;
    start();
    expect(b.visible('done')).toEqual(rows);
    expect(b.updates).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(b.updates).toHaveLength(1);
    for (const row of rows) {
      expect(b.cell(row).enteredAt).toEqual({ done: START + 1000 });
    }
    expect(b.cell(elsewhere)).not.toHaveProperty('enteredAt');
    vi.advanceTimersByTime(23 * HOUR);
    expect(b.visible('done')).toEqual(rows);
    vi.advanceTimersByTime(2 * HOUR);
    expect(b.visible('done')).toEqual([]);
    expect(b.updates).toHaveLength(1);
  });

  test('undo of a move still works after the clock was started', () => {
    const { store } = b;
    const row = b.oldCard('todo');
    store.captureSync();
    store.transact(() => {
      b.db.props.cells[row][b.status] = { columnId: b.status, value: 'done' };
    });
    b.board.autoHideSet({ columns: ['done'] });
    store.undo();
    store.redo();
    start();
    vi.advanceTimersByTime(1000);
    expect(b.cell(row).enteredAt).toEqual({ done: START + 1000 });
    store.undo();
    expect(b.cell(row)).toEqual({ columnId: b.status, value: 'todo' });
  });

  test('the clock is not started by people who can only read', () => {
    const row = b.oldCard('done');
    const known = b.board.addCard('end', 'done');
    b.board.autoHideSet({ columns: ['done'] });
    b.store.readonly = true;
    b.updates.length = 0;
    start();
    vi.advanceTimersByTime(100 * HOUR);
    expect(b.updates).toEqual([]);
    expect(b.visible('done')).toEqual([row]);
    expect(b.hidden('done')).toEqual([known]);

    b.board.autoHideSet({ columns: [] });
    b.source.cellValueChange(row, b.status, 'todo');
    expect(b.updates).toEqual([]);
  });

  test('people who only edit cards start clocks but cannot change it', () => {
    const row = b.oldCard('done');
    b.board.autoHideSet({ columns: ['done'] });
    b.store.cardsOnly = true;
    b.board.autoHideSet({ columns: [], hours: 1 });
    expect(b.stored()['prop:views'][0].autoHide).toEqual({
      propertyId: b.status,
      columns: ['done'],
      hours: 24,
    });
    start();
    vi.advanceTimersByTime(1000);
    expect(b.cell(row).enteredAt).toEqual({ done: START + 1000 });
  });

  test('skips cards that are gone', () => {
    const row = b.oldCard('done');
    const { source, status } = b;
    b.updates.length = 0;
    source.cellEnteredAtStart(['nope'], status, 'done', START);
    source.cellEnteredAtStart([row], 'nope', 'done', START);
    source.cellEnteredAtStart([row], status, 'todo', START);
    expect(b.updates).toEqual([]);
  });

  test('a card moved by somebody with a slow clock stays for a while', () => {
    const row = b.board.addCard('end', 'todo');
    b.board.autoHideSet({ columns: ['done'], hours: 1 });
    start();
    vi.advanceTimersByTime(2 * 60_000);
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(b.store.spaceDoc));
    const cells = (
      remote.getMap('blocks').get(b.db.id) as Y.Map<Y.Map<Y.Map<unknown>>>
    ).get('prop:cells')!;
    const cell = new Y.Map<unknown>();
    cell.set('columnId', b.status);
    cell.set('value', 'done');
    cell.set('enteredAt', new Y.Map([['done', START - 100 * HOUR]]));
    cells.get(row)!.set(b.status, cell);
    Y.applyUpdate(b.store.spaceDoc, Y.encodeStateAsUpdate(remote), 'remote');

    expect(b.source.cellEnteredAtGet(row, b.status, 'done')).toBe(
      START - 100 * HOUR
    );
    expect(b.visible('done')).toEqual([row]);
    vi.advanceTimersByTime(HOUR + 60_000);
    expect(b.visible('done')).toEqual([]);
  });

  test('a time in the future keeps the card visible', () => {
    const row = b.board.addCard('end', 'done');
    b.board.autoHideSet({ columns: ['done'], hours: 1 });
    vi.setSystemTime(START - 48 * HOUR);
    start();
    vi.advanceTimersByTime(47 * HOUR);
    expect(b.visible('done')).toEqual([row]);
  });

  test('belongs to one property and pauses while grouped by another', () => {
    const { board, db, source } = b;
    const other = addProperty(
      db,
      'end',
      propertyModelPresets.checkboxPropertyModelConfig.create('Sent')
    );
    const row = board.addCard('end', 'done');
    source.cellValueChange(row, other, true);
    board.autoHideSet({ columns: ['done'], hours: 1 });
    vi.advanceTimersByTime(2 * HOUR);
    start();
    expect(b.visible('done')).toEqual([]);
    board.groupTrait.changeGroup(other);
    expect(b.visible('true')).toEqual([row]);
    board.groupTrait.changeGroup(b.status);
    expect(b.visible('done')).toEqual([]);
  });

  test('a personal board keeps its own notes and does not write the page', () => {
    const row = b.oldCard('done');
    const known = b.board.addCard('end', 'done');
    b.source = new DatabaseBlockDataSource(b.db, source => {
      source.personalViews = createPersonalViews();
    });
    b.store.readonly = true;
    b.updates.length = 0;
    const { viewManager } = b.source;
    const mine = viewManager.viewGet(
      viewManager.viewSaveAsPersonal(b.board.id)!
    ) as KanbanSingleView;
    mine.autoHideSet({ columns: ['done'] });
    start(mine);
    vi.advanceTimersByTime(23 * HOUR);
    expect(b.visible('done', mine)).toEqual([row, known]);
    vi.advanceTimersByTime(2 * HOUR);
    expect(b.visible('done', mine)).toEqual([]);
    expect(b.visible('done')).toEqual([row, known]);
    expect(b.updates).toEqual([]);

    b.store.readonly = false;
    const shared = viewManager.viewPublish(mine.id)!;
    expect(viewManager.viewDataGet(shared)).not.toHaveProperty('autoHideSeen');
  });
});
