import type { ParagraphBlockModel } from '@blocksuite/affine-model';
import type { CardActivityProvider } from '@blocksuite/data-view';
import { signal } from '@preact/signals-core';
import { describe, expect, test, vi } from 'vitest';

import { createBoard } from './board-utils.js';

const provider = (take: boolean) => ({
  available$: signal(true),
  panel: () => ({ unmount: () => {}, update: () => {} }),
  intercept: vi.fn<CardActivityProvider['intercept']>(() => take),
  isLocked: vi.fn<CardActivityProvider['isLocked']>(() => take),
});

const setup = (take: boolean) => {
  const board = createBoard();
  const card = board.source.rowAdd('end');
  board.source.cellValueChange(card, board.status, 'todo');
  (board.store.getModelById(card) as ParagraphBlockModel).props[
    'meta:createdBy'
  ] = 'mira';
  const activity = provider(take);
  board.source.cardActivity = activity;
  board.updates.length = 0;
  return { ...board, card, activity };
};

describe('changes that need an approval', () => {
  test('a change that was taken over is not written', () => {
    const { source, card, status, activity, cell, updates, store, db } =
      setup(true);
    source.cellValueChange(card, status, 'done');

    expect(cell(card).value).toBe('todo');
    expect(updates).toHaveLength(0);
    expect(activity.intercept).toHaveBeenCalledTimes(1);
    expect(activity.intercept.mock.calls[0]![0]).toMatchObject({
      docId: store.id,
      boardId: db.id,
      cardId: card,
      creatorId: 'mira',
      column: { id: status, name: 'Status', type: 'select' },
      value: 'done',
    });
    expect(source.cellNeedsApproval(card, status)).toBe(true);
  });

  test('other changes are written as before', () => {
    const { source, card, status, cell } = setup(false);
    source.cellValueChange(card, status, 'done');
    expect(cell(card).value).toBe('done');
    expect(source.cellNeedsApproval(card, status)).toBe(false);
  });

  test('without the service nothing is asked', () => {
    const { source, card, status, cell } = setup(true);
    source.cardActivity = undefined;
    source.cellValueChange(card, status, 'done');
    expect(cell(card).value).toBe('done');
    expect(source.cellNeedsApproval(card, status)).toBe(false);
  });
});
