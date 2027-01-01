import { describe, expect, it } from 'vitest';
import type * as Y from 'yjs';

import { readBoards } from '../../src/board/read.js';
import { screensText } from '../../src/screens/value.js';
import { changesMessage, netChanges } from '../../src/slack/messages.js';
import { createBoard, setCell, toY } from '../helpers/board.js';

const picked = (title: string, ...notes: string[]) => ({
  id: title,
  product: 'mobile',
  key: title,
  title,
  area: 'Orders',
  image: 'a'.repeat(64),
  pins: notes.map((note, index) => ({ id: `${index}`, x: 0.5, y: 0.5, note })),
});

const cardWith = (value: unknown) => {
  const doc = createBoard([{ id: 'c', title: 'Fix', status: 'To do' }]);
  const board = doc.getMap('blocks').get('board') as Y.Map<any>;
  board
    .get('prop:columns')
    .push([toY({ id: 'scr', type: 'screens', name: 'Screens', data: {} })]);
  setCell(doc, 'c', 'scr', value);
  return readBoards(doc, 'Asia/Kolkata')[0]!.cards[0]!;
};
const context = {
  workspaceId: 'w',
  publicUrl: 'https://affine.example.test',
  zone: 'Asia/Kolkata',
  nameOf: (id: string) => id,
};
const say = (before: unknown, after: unknown) => {
  const outbox = (value: unknown) => {
    const { title, status, assigneeIds, due, fields, screens } =
      cardWith(value);
    return { title, status, assigneeIds, due, fields, screens } as any;
  };
  return changesMessage(
    netChanges([
      {
        docId: 'd',
        cardId: 'c',
        kind: 'changed',
        before: before === undefined ? null : outbox(before),
        after: outbox(after),
      },
    ]),
    context
  );
};

describe('screens on a card', () => {
  it('reads names and pins as text for the history', () => {
    const card = cardWith([
      picked('Order done', 'Change the <icon>\ncolour', ''),
      picked('Bank overview'),
    ]);
    expect(card.fields.Screens).toBe(
      'Order done (1: Change the <icon> colour; 2), Bank overview'
    );
    expect(card.screens).toEqual({
      field: 'Screens',
      names: ['Order done', 'Bank overview'],
    });
    // Not a value that could be put back or approved.
    expect(card.cells).not.toHaveProperty('scr');
  });

  it.each([[null], ['text'], [[1, null, {}]], [{ a: 1 }]])(
    'survives %j',
    value => {
      expect(screensText(value)).toBe('');
      expect(cardWith(value).screens).toBeUndefined();
    }
  );

  it('names the screens in Slack, without the pins', () => {
    const many = ['A', 'B', 'C', 'D', 'E'].map(name => picked(name, 'x'));
    expect(say([], [picked('Order <!channel>')])).toContain(
      'Screens: Order &lt;!channel&gt;'
    );
    expect(say([], many)).toContain('Screens: A, B, C and 2 more');
    expect(say(undefined, many)).toContain('Screens: A, B, C and 2 more');
    expect(say([picked('A')], [])).toContain('Screens: A → none');
    expect(say([picked('A')], [picked('A')])).toBeNull();
  });
});
