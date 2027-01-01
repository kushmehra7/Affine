import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { nextEnteredAt } from '../../src/board/entered-at.js';
import { readBoards, withLinkNames } from '../../src/board/read.js';
import {
  addCard,
  addNote,
  findCard,
  updateCard,
} from '../../src/board/write.js';
import { createBoard, setCell, statusId } from '../helpers/board.js';

const ZONE = 'Asia/Kolkata';
const DUE = Date.parse('2027-01-10T00:00:00+05:30');
const cards = (doc: Y.Doc) => readBoards(doc, ZONE)[0]!.cards;
const cellOf = (doc: Y.Doc, card: string, column: string) =>
  (
    (doc.getMap('blocks').get('board') as any)
      .get('prop:cells')
      .get(card)
      .get(column) as Y.Map<any>
  ).toJSON();

describe('reading boards', () => {
  it('reads cards as the editor stores them', () => {
    const doc = createBoard([
      {
        id: 'c1',
        title: 'Ship\nit',
        status: 'To do',
        assignees: ['u1', 'u1', 'u2'],
        due: DUE,
        priority: 'High',
        notes: 'x'.repeat(250),
      },
      { id: 'c2', title: '' },
    ]);
    const [board] = readBoards(doc, ZONE);
    expect(board).toMatchObject({ id: 'board', title: 'Sprint' });
    expect(board!.cards[0]).toMatchObject({
      title: 'Ship it',
      status: 'To do',
      assigneeIds: ['u1', 'u2'],
      due: DUE,
      fields: { Priority: 'High' },
    });
    expect(board!.cards[0]!.fields.Notes).toContain('250 characters');
    expect(board!.cards[1]).toMatchObject({
      title: '',
      status: null,
      assigneeIds: [],
      due: null,
      fields: {},
    });
  });

  it('leaves out databases without a status', () => {
    const doc = createBoard([{ id: 'c1', title: 'a' }]);
    const board = doc.getMap('blocks').get('board') as Y.Map<any>;
    (board.get('prop:columns') as Y.Array<any>).get(0).set('type', 'number');
    expect(readBoards(doc, ZONE)).toEqual([]);
  });

  it('survives broken data', () => {
    const doc = createBoard([{ id: 'c1', title: 'a', status: 'To do' }]);
    setCell(doc, 'c1', 'assignee', 'not a list');
    setCell(doc, 'c1', 'due', 'tomorrow');
    setCell(doc, 'c1', 'status', { odd: true });
    (doc.getMap('blocks').get('board') as any)
      .get('sys:children')
      .push(['missing', 'c1']);
    expect(cards(doc)).toHaveLength(1);
    expect(cards(doc)[0]).toMatchObject({
      assigneeIds: [],
      due: null,
      status: null,
    });
  });

  it('does not put names of linked docs into titles by itself', () => {
    const title = new Y.Text();
    title.applyDelta([
      { insert: 'See ' },
      {
        insert: ' ',
        attributes: { reference: { type: 'LinkedPage', pageId: 'secret' } },
      },
    ]);
    const card = cards(createBoard([{ id: 'c1', title }]))[0]!;
    expect(card).toMatchObject({
      title: 'See Linked page',
      linkedDocIds: ['secret'],
    });
    expect(withLinkNames(card, () => undefined)).toBe('See Linked doc');
    expect(withLinkNames(card, () => 'Plan $&')).toBe('See Plan $&');
  });
});

describe('the time a card entered its column', () => {
  it('is new for new columns, kept for old ones and absent when unknown', () => {
    expect(nextEnteredAt(undefined, 'a', 5)).toEqual({ a: 5 });
    expect(nextEnteredAt({ value: 'a', enteredAt: { a: 1 } }, 'a', 5)).toEqual({
      a: 1,
    });
    expect(nextEnteredAt({ value: 'a' }, 'a', 5)).toBeUndefined();
    expect(
      nextEnteredAt({ value: ['a'], enteredAt: { a: 1 } }, ['a', 'b'], 5)
    ).toEqual({ a: 1, b: 5 });
    expect(
      nextEnteredAt({ value: 'a', enteredAt: { a: 1 } }, null, 5)
    ).toBeUndefined();
  });

  it('is written with a new status', () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    try {
      const doc = createBoard([{ id: 'c1', title: 'a', status: 'To do' }]);
      updateCard(doc, 'c1', { status: 'done' }, ZONE);
      expect(cellOf(doc, 'c1', 'status')).toEqual({
        columnId: 'status',
        value: statusId('Done'),
        enteredAt: { [statusId('Done')]: 1_800_000_000_000 },
      });
      expect(cards(doc)[0]).toMatchObject({
        status: 'Done',
        statusSince: 1_800_000_000_000,
      });
      vi.advanceTimersByTime(1000);
      updateCard(doc, 'c1', { status: 'Done' }, ZONE);
      expect(cards(doc)[0]!.statusSince).toBe(1_800_000_000_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('writing cards', () => {
  it('sends only the change, which merges with what others do', () => {
    const doc = createBoard([{ id: 'c1', title: 'a', status: 'To do' }]);
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    setCell(other, 'c1', 'priority', 'priority-high');
    const update = updateCard(
      doc,
      'c1',
      {
        title: 'b',
        status: 'In progress',
        assigneeIds: ['u1'],
        dueDate: '2027-01-10',
      },
      ZONE
    );
    Y.applyUpdate(other, update);
    expect(cards(other)[0]).toMatchObject({
      title: 'b',
      status: 'In progress',
      assigneeIds: ['u1'],
      due: DUE,
      fields: { Priority: 'High' },
    });
  });

  it('adds cards with a status', () => {
    const doc = createBoard();
    const { cardId } = addCard(
      doc,
      { title: 'New', assigneeIds: ['u1'], priority: 'low' },
      ZONE
    );
    expect(findCard(doc, cardId, ZONE).card).toMatchObject({
      title: 'New',
      status: 'To do',
      assigneeIds: ['u1'],
      fields: { Priority: 'Low' },
    });
    expect(
      (doc.getMap('blocks').get(cardId) as Y.Map<any>).toJSON()
    ).toMatchObject({
      'sys:id': cardId,
      'sys:flavour': 'affine:paragraph',
      'sys:version': 1,
      'sys:children': [],
      'prop:type': 'text',
      'prop:text': 'New',
    });
  });

  it('appends notes', () => {
    const doc = createBoard([
      { id: 'c1', title: 'a', notes: 'old' },
      { id: 'c2', title: 'b' },
    ]);
    addNote(doc, 'c1', 'new', ZONE);
    addNote(doc, 'c2', 'first', ZONE);
    expect(cellOf(doc, 'c1', 'notes').value).toBe('old\nnew');
    expect(cellOf(doc, 'c2', 'notes').value).toBe('first');
  });

  it('refuses what the board does not have', () => {
    const doc = createBoard([{ id: 'c1', title: 'a' }]);
    expect(() => updateCard(doc, 'c1', { status: 'Nope' }, ZONE)).toThrow(
      /one of: To do/
    );
    expect(() => updateCard(doc, 'zz', { status: 'Done' }, ZONE)).toThrow(
      /does not exist/
    );
    expect(() =>
      updateCard(doc, 'c1', { dueDate: '2027-02-31' }, ZONE)
    ).toThrow(/dueDate/);
    // Ids of other blocks are not cards.
    expect(() => updateCard(doc, 'note', { title: 'x' }, ZONE)).toThrow(
      /does not exist/
    );
  });

  it('keeps titles that link to a doc', () => {
    const title = new Y.Text();
    title.insert(0, ' ', { reference: { type: 'LinkedPage', pageId: 'p' } });
    const doc = createBoard([{ id: 'c1', title }]);
    expect(() => updateCard(doc, 'c1', { title: 'x' }, ZONE)).toThrow(
      /Rename the doc/
    );
  });
});
