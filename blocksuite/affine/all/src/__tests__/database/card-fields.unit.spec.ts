import { addProperty } from '@blocksuite/affine-block-database';
import { propertyModelPresets } from '@blocksuite/data-view/property-pure-presets';
import { expect, test } from 'vitest';

import { createBoard } from './board-utils.js';

test('a card leaves out fields without a value, unless the view shows them', () => {
  const { db, source, board, status } = createBoard();
  const add = (config: { create: (name: string) => any }, name: string) =>
    addProperty(db, 'end', config.create(name));
  const due = add(propertyModelPresets.datePropertyModelConfig, 'Due');
  const bar = add(propertyModelPresets.progressPropertyModelConfig, 'Progress');
  const tick = add(propertyModelPresets.checkboxPropertyModelConfig, 'Called');
  const card = source.rowAdd('end');
  source.cellValueChange(card, status, 'todo');
  const shown = () => board.cardFields(card).map(({ id }) => id);

  // An empty box is an answer, not a missing one.
  expect(shown()).toEqual([status, tick]);
  source.cellValueChange(card, due, Date.now());
  source.cellValueChange(card, bar, 20);
  expect(shown()).toEqual([status, due, bar, tick]);
  source.cellValueChange(card, bar, 0);
  source.cellValueChange(card, due, null);
  expect(shown()).toEqual([status, tick]);

  board.showEmptyFieldsSet(true);
  expect(shown()).toEqual([status, due, bar, tick]);
  // A field that was switched off for all cards stays off.
  board.cardFieldHideSet(due, true);
  expect(shown()).toEqual([status, bar, tick]);
});
