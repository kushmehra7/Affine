import { describe, expect, it } from 'vitest';

import { readBoards } from '../../src/board/read.js';
import { addCard } from '../../src/board/write.js';
import { cardChanges } from '../../src/cards/changes.js';
import {
  decidersOf,
  isProtected,
  sameValue,
  type StoredColumn,
  storedColumns,
  valueProblem,
  valueText,
} from '../../src/cards/protected.js';
import { changesMessage } from '../../src/slack/messages.js';
import { EditorLog } from '../../src/worker/editors.js';
import { createBoard } from '../helpers/board.js';

const ZONE = 'Asia/Kolkata';
const column = (
  name: string,
  type: string,
  role?: StoredColumn['role']
): StoredColumn => ({
  id: name.toLowerCase(),
  name,
  type,
  options: [
    { id: 'o1', name: 'High' },
    { id: 'o2', name: 'Low' },
  ],
  role,
});

describe('protected columns', () => {
  const columns = storedColumns(readBoards(createBoard(), ZONE)[0]!);
  const named = (names: string[], dueDate = false) =>
    columns
      .filter(item => isProtected(item, { dueDate, names }))
      .map(({ name }) => name);

  it('are the due date and the named ones, whatever the spelling', () => {
    expect(named([], true)).toEqual(['Due date']);
    expect(named([' PRIORITY ', 'assignee'])).toEqual(['Assignee', 'Priority']);
    expect(named([])).toEqual([]);
  });

  it('are never the status, and never text or files', () => {
    expect(named(['Status', 'Notes'], true)).toEqual(['Due date']);
    expect(
      isProtected(column('Proof', 'attachment'), {
        dueDate: true,
        names: ['proof'],
      })
    ).toBe(false);
  });

  it('treat every kind of empty as the same value', () => {
    for (const empty of [undefined, null, '', [], false])
      expect(sameValue(empty, null)).toBe(true);
    expect(sameValue(0, null)).toBe(false);
    expect(sameValue(['a'], ['a'])).toBe(true);
    expect(sameValue(['a'], ['b'])).toBe(false);
  });

  it('only take values that fit the column', () => {
    const members = new Set(['u1']);
    const problem = (type: string, value: unknown) =>
      valueProblem(column('X', type), value, members);
    for (const [type, value] of [
      ['date', 1_800_000_000_000],
      ['select', 'o1'],
      ['multi-select', ['o1', 'o2']],
      ['member', ['u1']],
      ['number', -3],
      ['progress', 40],
      ['checkbox', true],
      ['date', null],
    ] as const)
      expect(problem(type, value), type).toBeUndefined();
    for (const [type, value] of [
      ['date', 'tomorrow'],
      ['date', { a: 1 }],
      ['select', 'o9'],
      ['multi-select', 'o1'],
      ['member', ['stranger']],
      ['number', Number.NaN],
      ['progress', 101],
      ['rich-text', 'x'],
    ] as const)
      expect(problem(type, value), type).toBeDefined();
  });

  it('are shown as people read them', () => {
    const show = (type: string, value: unknown) =>
      valueText(column('X', type), value, ZONE, id => `name of ${id}`);
    // Midnight in India is the day before in UTC.
    expect(show('date', Date.parse('2027-01-30T18:30:00Z'))).toBe(
      '31 Jan 2027'
    );
    expect(show('select', 'o1')).toBe('High');
    expect(show('member', ['u1', 'u2'])).toBe('name of u1, name of u2');
    expect(show('progress', 40)).toBe('40%');
    expect(show('date', null)).toBeNull();
  });
});

it('decide: the creator, or owner and admins when the creator is gone', () => {
  const members = [
    { id: 'owner', role: 'Owner' as const },
    { id: 'admin', role: 'Collaborator' as const },
    { id: 'guest', role: 'External' as const },
    { id: 'u1', role: 'Collaborator' as const },
  ];
  const admins = ['admin', 'guest', 'left'];
  expect(decidersOf('u1', members, admins)).toEqual(['u1']);
  expect(decidersOf('gone', members, admins)).toEqual(['owner', 'admin']);
  expect(decidersOf(null, members, admins)).toEqual(['owner', 'admin']);
});

describe('differences of a card', () => {
  const card = {
    title: 'A',
    status: 'To do',
    assigneeIds: ['u1'],
    due: 1,
    fields: { Priority: 'High', Hours: '3' } as Record<string, string>,
  };
  const columns = [
    column('Stage', 'select', 'status'),
    column('Priority', 'select'),
    column('Hours', 'number'),
  ];

  it('cover every field, under the name of its column', () => {
    expect(
      cardChanges(
        card,
        {
          title: 'B',
          status: 'Done',
          assigneeIds: ['u2'],
          due: null,
          fields: { Hours: '4', Extra: 'x' },
        },
        columns,
        [...columns, column('Extra', 'link')]
      )
    ).toEqual([
      { field: 'Title', kind: 'text', from: 'A', to: 'B' },
      { field: 'Stage', kind: 'text', from: 'To do', to: 'Done' },
      { field: 'Assignees', kind: 'people', from: ['u1'], to: ['u2'] },
      { field: 'Due date', kind: 'date', from: 1, to: null },
      { field: 'Priority', kind: 'text', from: 'High', to: null },
      { field: 'Hours', kind: 'text', from: '3', to: '4' },
      { field: 'Extra', kind: 'text', from: null, to: 'x' },
    ]);
  });

  it('leave out what only happened to a column', () => {
    const renamed = columns.map(item =>
      item.name === 'Hours' ? { ...item, name: 'Effort' } : item
    );
    expect(
      cardChanges(
        card,
        { ...card, fields: { Priority: 'High', Effort: '3' } },
        columns,
        renamed
      )
    ).toEqual([]);
    expect(
      cardChanges(
        card,
        { ...card, fields: { Priority: 'High' } },
        columns,
        columns.slice(0, 2)
      )
    ).toEqual([]);
    const converted = columns.map(item =>
      item.name === 'Hours' ? { ...item, type: 'link' } : item
    );
    expect(
      cardChanges(
        card,
        { ...card, fields: { Priority: 'High', Hours: '3 h' } },
        columns,
        converted
      )
    ).toEqual([]);
  });
});

describe('who changed a board', () => {
  it('is known only when nothing was missed', () => {
    const log = new EditorLog();
    log.add('d', 5, 'early');
    log.opened('d');
    log.add('d', 10, 'u1');
    // What happened before it was opened is not known.
    expect(log.until('d', 10)).toEqual([]);
    log.settled('d', 10);
    log.add('d', 20, 'u1');
    log.add('d', 21, 'u2');
    log.add('d', 30, 'u3');
    expect(log.until('d', 21)).toEqual(['u1', 'u2']);
    log.settled('d', 21);
    expect(log.until('d', 30)).toEqual(['u3']);
  });

  it('is unknown when the newest change was not announced', () => {
    const log = new EditorLog();
    log.opened('d');
    log.settled('d', 10);
    log.add('d', 20, 'u1');
    expect(log.isBehind('d', 25)).toBe(true);
    expect(log.until('d', 25)).toEqual([]);
    expect(log.isBehind('d', 10)).toBe(false);
  });

  it('survives a moment without announcements only if nothing happened', () => {
    const log = new EditorLog();
    log.opened('d');
    log.settled('d', 10);
    log.add('d', 20, 'u1');
    log.opened('new');
    const newest = log.newest();
    expect([...newest]).toEqual([
      ['d', 20],
      ['new', undefined],
    ]);
    log.verify('d', newest.get('d'), 20);
    log.add('d', 30, 'u2');
    expect(log.until('d', 30)).toEqual(['u1', 'u2']);
    // Something happened. That it was also announced proves nothing: there may
    // have been another change before it.
    log.verify('d', 30, 35);
    log.add('d', 40, 'u1');
    expect(log.until('d', 40)).toEqual([]);
    log.verify('new', newest.get('new'), 5);
    expect(log.until('new', 5)).toEqual([]);
    log.verify('closed', 5, 6);
    expect(log.isOpen('closed')).toBe(false);
  });

  it('is unknown when a change came without a person, or before it was opened', () => {
    const log = new EditorLog();
    log.opened('d');
    log.settled('d', 10);
    log.add('d', 11, 'u1');
    log.add('d', 12);
    expect(log.until('d', 12)).toEqual([]);
    log.close('d');
    log.opened('d');
    log.add('d', 13, 'u1');
    expect(log.until('d', 13)).toEqual([]);
  });
});

it('a new card carries its creator', () => {
  const doc = createBoard();
  addCard(doc, { title: 'New' }, ZONE, 'u1');
  expect(readBoards(doc, ZONE)[0]!.cards[0]).toMatchObject({ createdBy: 'u1' });
});

it('messages about comments and requests cannot mention or link', () => {
  const context = {
    workspaceId: 'w',
    publicUrl: 'https://a.test',
    zone: ZONE,
    nameOf: () => 'Asha',
  };
  const base = { docId: 'd', cardId: 'c' };
  const note = { id: '1', actorId: 'u1', title: 'Task', text: '<!channel> hi' };
  const text = changesMessage([], context, 'u2', [
    { ...base, kind: 'comment', note },
    {
      ...base,
      kind: 'request',
      note: { ...note, field: 'Due', from: null, to: '3 Jan 2027' },
    },
    {
      ...base,
      kind: 'decision',
      note: {
        ...note,
        text: null,
        field: 'Due',
        from: null,
        to: '3 Jan 2027',
        approved: false,
      },
    },
  ])!;
  expect(text).not.toContain('<!channel>');
  expect(text).toContain('Asha commented');
  expect(text).toContain('asks to change Due: none → 3 Jan 2027');
  expect(text).toContain('Asha rejected your change of Due');
});
