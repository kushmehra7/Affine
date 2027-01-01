/**
 * @vitest-environment happy-dom
 */
import 'fake-indexeddb/auto';

import { getStoreManager } from '@affine/core/blocksuite/manager/store';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { TestWorkspace } from '@blocksuite/affine/store/test';
import { nanoid } from 'nanoid';
import { expect, test, vi } from 'vitest';

import { buildBoard } from './build';
import { BOARD_TEMPLATES } from './templates';
import { writeBoard } from './write';

vi.mock('emoji-mart', () => ({ Picker: vi.fn() }));

const createStore = () => {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  const store = workspace.createDoc('board').getStore({
    extensions: getStoreManager().config.init().value.get('store'),
  });
  store.load();
  return store;
};

test.each(BOARD_TEMPLATES)('writes $name in one transaction', template => {
  const store = createStore();
  let updates = 0;
  store.spaceDoc.on('update', () => updates++);

  const content = buildBoard(template, nanoid, color => color);
  writeBoard(store, template.name, content);

  expect(updates).toBe(1);
  const [block] = store.getBlocksByFlavour('affine:database');
  const database = block.model as DatabaseBlockModel;
  expect(database.children.map(row => row.text?.toString())).toEqual(
    template.cards.map(card => card.title)
  );
  expect(database.props.columns.map(column => column.id)).toEqual(
    template.fields.map(field => field.id)
  );
  expect(database.props.views).toHaveLength(2);
  expect(database.props.cells[content.rows[0].id].status.value).toMatch(
    /^status-/
  );
});

test('throws when a block cannot be written', () => {
  const content = buildBoard(
    BOARD_TEMPLATES[0],
    () => 'same-id',
    c => c
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => writeBoard(createStore(), 'Board', content)).toThrow();
});
