import { describe, expect, it } from 'vitest';
import type * as Y from 'yjs';

import type { Member } from '../../src/affine/api.js';
import { nameId, NameResolver } from '../../src/assignees/names.js';
import {
  isAssignmentName,
  isDueName,
  isPriorityName,
  priorityRank,
} from '../../src/board/columns.js';
import { readBoards } from '../../src/board/read.js';
import { addCard, updateCard } from '../../src/board/write.js';
import { setCell, toY } from '../helpers/board.js';
import { createRealBoard, PEOPLE } from '../helpers/real-board.js';

const member = (
  id: string,
  name: string,
  role: Member['role'] = 'Collaborator'
): Member => ({
  id,
  name,
  role,
  email: `${id}@example.test`,
  avatarUrl: null,
});
const TEAM = [
  member('n', 'Robin Iyer'),
  member('s', 'tomas  RAO'),
  member('k', 'Alex Varma'),
  member('j', 'Jamie'),
  member('c', 'Mr. Christopher Pillai'),
];
const resolver = (members = TEAM, manual: [string, string | null][] = []) =>
  new NameResolver(members, manual);

describe('names on the board', () => {
  it('of the team find their members', () => {
    expect(PEOPLE.map(name => resolver().match(name))).toEqual(
      ['n', 's', 'k', 'j', 'c'].map(userId => ({
        userId,
        source: 'auto',
        candidates: [userId],
      }))
    );
  });

  it.each([
    ['Alex Varma', 'k'],
    ['  ALEXVARMA sir', 'k'],
    ["Robin Ma'am", 'n'],
    ['Robin Ma’am', 'n'],
    ['Mr Tomas Ji', 's'],
    // Another family name is another person.
    ['Alex Mehta', null],
    // Parts of a name are not a name.
    ['Kus', null],
    ['Varma', null],
    ['Sir', null],
    ['', null],
  ])('%s', (name, userId) => {
    expect(resolver().match(name).userId).toBe(userId);
  });

  it('are never guessed when two people could be meant', () => {
    const two = [...TEAM, member('k2', 'Alex Nair')];
    expect(resolver(two).match('Alex SIr')).toEqual({
      userId: null,
      source: 'none',
      candidates: ['k', 'k2'],
    });
    expect(resolver(two).match('Alex Nair').userId).toBe('k2');
    // Somebody who is only called Alex does not settle it either.
    expect(
      resolver([...TEAM, member('k3', 'Alex')]).match('Alex').userId
    ).toBeNull();
    expect(
      resolver([member('a', 'Asha Roy'), member('b', 'asha roy')]).match(
        'Asha Roy'
      ).userId
    ).toBeNull();
  });

  it('do not find guests', () => {
    expect(
      resolver([member('x', 'Robin', 'External')]).match('Robin').userId
    ).toBeNull();
  });

  it('follow a manual choice before everything else', () => {
    const manual = resolver(TEAM, [
      ['Alex SIr', 'n'],
      ['Robin', null],
    ]);
    expect(manual.match('alex  sir')).toMatchObject({
      userId: 'n',
      source: 'manual',
    });
    // "Nobody" is a choice too.
    expect(manual.match('Robin')).toMatchObject({
      userId: null,
      source: 'manual',
    });
    expect(manual.match('Alex').source).toBe('auto');
  });

  it('become people, and stay names without a match', () => {
    const names = resolver(TEAM);
    expect(
      names.people(['k', nameId('Alex SIr'), nameId('Ravi'), nameId('RAVI ')])
    ).toEqual(['k', nameId('Ravi')]);
    expect(names.label(nameId('Ravi'))).toBe('Ravi');
    expect(names.label('k')).toBe('Alex Varma');
    expect(names.label('gone')).toBeUndefined();
  });
});

describe('columns', () => {
  it('mean assignment only with a clear name', () => {
    const yes = [
      'Work Assigned to',
      'Assigned to',
      'assigned  TO:',
      'AssignedTo',
      'Assignee',
      'Assignees',
      'Owner',
      'Task owner',
      'Responsible',
      'Assigned',
    ];
    const no = [
      'Created By',
      'Assigned by',
      'Assigned date',
      'Product',
      'Homeowner',
      'Owner team',
      'Reviewer',
      'Assignment type',
      '',
    ];
    expect(yes.filter(name => !isAssignmentName(name))).toEqual([]);
    expect(no.filter(name => isAssignmentName(name))).toEqual([]);
  });

  it('are deadlines however they are written', () => {
    const yes = [
      'DeadLine',
      'Deadline',
      'dead line',
      'Due',
      'due date',
      'DueDate',
      'DUE_DATE',
      'Due on',
    ];
    const no = [
      'Issue Created Date',
      'Estimated Time',
      'Residue',
      'Date',
      'Dues paid',
    ];
    expect(yes.filter(name => !isDueName(name))).toEqual([]);
    expect(no.filter(name => isDueName(name))).toEqual([]);
  });

  it('hold priorities in order', () => {
    expect(
      ['Priority', 'PRIORITY ', 'Task priority'].every(isPriorityName)
    ).toBe(true);
    expect(isPriorityName('Priority reason')).toBe(false);
    const ranks = ['Urgent', 'HIGH', 'Mid', 'Medium', 'low'].map(priorityRank);
    expect(ranks).toEqual([0, 1, 2, 2, 3]);
    expect(priorityRank('High priority')).toBe(1);
    expect(priorityRank('Someday')).toBeGreaterThan(3);
    expect(priorityRank(null)).toBeGreaterThan(3);
  });
});

describe("the team's board", () => {
  const ZONE = 'Asia/Kolkata';
  const DUE = Date.parse('2027-01-10T00:00:00+05:30');
  const first = (doc: Y.Doc) => readBoards(doc, ZONE)[0]!.cards[0]!;
  const board = () =>
    createRealBoard([
      {
        id: 'a',
        title: 'A',
        status: 'In Progress',
        priority: 'High',
        to: 'Alex SIr',
        progress: 40,
        due: DUE,
      },
      { id: 'b', title: 'B' },
    ]);

  it('is read completely', () => {
    const doc = board();
    const [read] = readBoards(doc, ZONE);
    expect(read!.assigneeNames).toEqual(PEOPLE);
    expect(read!.cards[0]).toMatchObject({
      status: 'In Progress',
      priority: 'High',
      progress: 40,
      due: DUE,
      assigneeIds: [nameId('Alex SIr')],
      fields: { Priority: 'High', Progress: '40%' },
    });
    expect(read!.cards[0]!.fields).not.toHaveProperty('Work Assigned to');
    expect(read!.cards[1]).toMatchObject({
      assigneeIds: [],
      priority: null,
      progress: 0,
      due: null,
    });
  });

  it('uses a Member column when there is one', () => {
    const doc = board();
    const columns = (doc.getMap('blocks').get('board') as Y.Map<any>).get(
      'prop:columns'
    ) as Y.Array<any>;
    columns.push([toY({ id: 'm', name: 'People', type: 'member', data: {} })]);
    expect(first(doc)).toMatchObject({
      assigneeIds: [],
      fields: { 'Work Assigned to': 'Alex SIr' },
    });
    setCell(doc, 'a', 'm', ['k']);
    expect(first(doc).assigneeIds).toEqual(['k']);
    expect(readBoards(doc, ZONE)[0]!.assigneeNames).toEqual([]);
  });

  it('is written with the options it has', () => {
    const doc = board();
    updateCard(
      doc,
      'a',
      { assigneeIds: () => [nameId('robin')], priority: 'medium' },
      ZONE
    );
    expect(first(doc)).toMatchObject({
      assigneeIds: [nameId('Robin')],
      priority: 'Mid',
    });
    const cell = (doc.getMap('blocks').get('board') as any)
      .get('prop:cells')
      .get('a')
      .get('c-to')
      .toJSON();
    expect(cell).toEqual({
      columnId: 'c-to',
      value: 'o0',
      enteredAt: { o0: expect.any(Number) },
    });
    updateCard(doc, 'a', { assigneeIds: () => [] }, ZONE);
    expect(first(doc).assigneeIds).toEqual([]);

    expect(() =>
      updateCard(doc, 'a', { assigneeIds: () => [nameId('Ravi')] }, ZONE)
    ).toThrow(/one of: Robin, Tomas Sir/);
    expect(() =>
      updateCard(
        doc,
        'a',
        { assigneeIds: () => [nameId('Robin'), nameId('Alex SIr')] },
        ZONE
      )
    ).toThrow(/only one/);
    expect(readBoards(doc, ZONE)[0]!.assigneeNames).toEqual(PEOPLE);
    const { cardId } = addCard(
      doc,
      { title: 'N', assigneeIds: () => [nameId('Alex SIr')] },
      ZONE
    );
    expect(
      readBoards(doc, ZONE)[0]!.cards.find(({ id }) => id === cardId)!
        .assigneeIds
    ).toEqual([nameId('Alex SIr')]);
  });
});
