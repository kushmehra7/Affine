import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { nameId } from '../../src/assignees/names.js';
import { readBoards } from '../../src/board/read.js';
import { tidyBoard, type TidyPlan } from '../../src/board/tidy.js';
import { createBoard, setCell, toY } from '../helpers/board.js';

const ids: Record<string, string> = { 'Robin Roy': 'mira', Asha: 'asha' };
let doc: Y.Doc;
const board = () => doc.getMap('blocks').get('board') as Y.Map<any>;
const cards = () =>
  Object.fromEntries(
    readBoards(doc, 'Asia/Kolkata')[0]!.cards.map(card => [card.id, card])
  );
const tidy = (plan: Omit<TidyPlan, 'boardId'>) =>
  tidyBoard(
    doc,
    { boardId: 'board', ...plan },
    name => ids[name] ?? null,
    () => 'new-id'
  );

beforeEach(() => {
  doc = createBoard(
    ['a', 'b', 'c'].map(id => ({ id, title: id, status: 'To do' }))
  );
  const columns = board().get('prop:columns') as Y.Array<any>;
  // The field with members of the test board makes way for a list of names.
  const at = columns.toArray().findIndex(c => c.get('type') === 'member');
  columns.delete(at, 1);
  const select = (id: string, name: string, values: string[]) =>
    toY({
      id,
      name,
      type: 'select',
      data: {
        options: values.map(value => ({
          id: `${id}-${value}`,
          value,
          color: 'x',
        })),
      },
    });
  columns.push([
    select('who', 'Work Assigned to', ['Robin Roy', 'Asha', 'Robin']),
    select('cat', 'Category', ['SIP', 'Fixes']),
  ]);
  board().set(
    'prop:views',
    toY([
      {
        id: 'v',
        name: 'People',
        groupBy: { columnId: 'who', name: 'select', type: 'groupBy' },
        groupProperties: [{ key: 'who-Asha' }, { key: 'Ungroups' }],
        filter: {
          type: 'group',
          op: 'and',
          conditions: [
            {
              type: 'filter',
              left: { type: 'ref', name: 'who' },
              function: 'isOneOf',
              args: [{ type: 'literal', value: ['who-Asha'] }],
            },
          ],
        },
      },
    ])
  );
  setCell(doc, 'a', 'who', 'who-Robin Roy');
  setCell(doc, 'b', 'who', 'who-Asha');
  setCell(doc, 'a', 'cat', 'cat-SIP');
  setCell(doc, 'b', 'cat', 'cat-SIP');
});

describe('tidying a board', () => {
  it('turns names into members, in cards and views', () => {
    expect(cards().a!.assigneeIds).toEqual([nameId('Robin Roy')]);
    const plan = { members: { field: 'work assigned to' } };
    expect(tidy(plan)).toEqual([
      'work assigned to: 2 cards now name real members',
    ]);
    expect(cards()).toMatchObject({
      a: { assigneeIds: ['mira'] },
      b: { assigneeIds: ['asha'] },
      c: { assigneeIds: [] },
    });
    const view = board().get('prop:views').get(0).toJSON();
    expect(view.groupBy.name).toBe('multi-member');
    expect(view.groupProperties[0].key).toBe('asha');
    expect(view.filter.conditions[0]).toMatchObject({
      left: { name: 'who' },
      function: 'includesOneOfUsers',
      args: [{ type: 'literal', value: ['asha'] }],
    });
    expect(tidy(plan)).toEqual([]);
  });

  it('changes nothing when a name is nobody here', () => {
    setCell(doc, 'c', 'who', 'who-Robin');
    const before = Y.encodeStateAsUpdate(doc);
    expect(() =>
      tidy({ deleteCards: ['b'], members: { field: 'Work Assigned to' } })
    ).toThrow('Nobody is matched with: Robin');
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });

  it('moves cards to other options and removes unused ones', () => {
    const options = {
      field: 'Category',
      add: ['UI', 'Fixes'],
      cards: { a: 'UI' },
      remove: ['SIP'],
    };
    expect(() => tidy({ options })).toThrow('"SIP" is still used by: b');
    tidy({ options, deleteCards: ['b'], screensField: true });
    expect(Object.keys(cards())).toEqual(['a', 'c']);
    expect(cards().a!.fields.Category).toBe('UI');
    const [read] = readBoards(doc, 'Asia/Kolkata');
    expect(
      read!.columns.find(({ id }) => id === 'cat')!.options.map(o => o.name)
    ).toEqual(['Fixes', 'UI']);
    expect(read!.columns.at(-1)).toMatchObject({ type: 'screens' });
    expect(doc.getMap('blocks').has('b')).toBe(false);
    expect(
      tidy({ options: { ...options, cards: {} }, screensField: true })
    ).toEqual([]);
  });
});
