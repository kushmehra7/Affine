import { describe, expect, it } from 'vitest';

import { mayRead, visibleTo } from '../../src/reports/cards.js';
import { buildReport, type ReportCard } from '../../src/reports/metrics.js';

const at = (text: string) => Date.parse(`${text}+05:30`);
const NOW = at('2027-01-10T12:00:00');
const query = {
  from: at('2027-01-08T00:00:00'),
  to: at('2027-01-11T00:00:00'),
  zone: 'Asia/Kolkata',
  now: NOW,
};
let next = 0;
const card = (input: Partial<ReportCard>): ReportCard => ({
  docId: 'd',
  cardId: `c${++next}`,
  title: 't',
  status: 'To do',
  assigneeIds: [],
  due: null,
  done: false,
  deleted: false,
  createdAt: null,
  closedAt: null,
  closedAssigneeIds: [],
  closedDue: null,
  closedFrom: null,
  priority: null,
  ...input,
});
const closed = (input: Partial<ReportCard>) =>
  card({
    status: 'Done',
    done: true,
    closedAt: at('2027-01-09T10:00:00'),
    ...input,
  });

describe('reports', () => {
  it('counts what is open now', () => {
    const { totals, statuses } = buildReport(
      [
        card({ due: at('2027-01-09T00:00:00'), assigneeIds: ['a'] }),
        // Due today is not overdue.
        card({ due: at('2027-01-10T00:00:00') }),
        card({ status: null }),
        card({ deleted: true }),
        card({ done: true, status: 'Done' }),
      ],
      query
    );
    expect(totals).toMatchObject({
      open: 3,
      overdue: 1,
      unassigned: 2,
      closed: 0,
    });
    expect(statuses).toEqual([
      { status: 'To do', count: 2 },
      { status: 'Done', count: 1 },
      { status: 'No status', count: 1 },
    ]);
  });

  it('counts closed cards in the period, deleted ones too', () => {
    const cards = [
      closed({
        createdAt: at('2027-01-09T08:00:00'),
        closedDue: at('2027-01-09T00:00:00'),
      }),
      closed({
        createdAt: at('2027-01-09T06:00:00'),
        closedDue: at('2027-01-08T00:00:00'),
        deleted: true,
      }),
      closed({}),
      closed({ closedAt: query.to }),
      closed({ closedAt: query.from - 1 }),
    ];
    const { totals, closedCards } = buildReport(cards, query);
    expect(totals).toMatchObject({
      closed: 3,
      avgCloseHours: 3,
      onTimeRate: 0.5,
    });
    expect(
      closedCards.map(({ deleted, onTime, closeHours }) => [
        deleted,
        onTime,
        closeHours,
      ])
    ).toEqual([
      [false, true, 2],
      [true, false, 4],
      [false, null, null],
    ]);
  });

  it('is on time until the end of the due day in the workspace', () => {
    const late = closed({
      closedAt: at('2027-01-09T23:59:00'),
      closedDue: at('2027-01-09T00:00:00'),
    });
    expect(buildReport([late], query).totals.onTimeRate).toBe(1);
  });

  it('counts shared cards for each person and once in total', () => {
    const { totals, people } = buildReport(
      [
        card({ assigneeIds: ['a', 'b'] }),
        closed({ assigneeIds: ['c'], closedAssigneeIds: ['a', 'b'] }),
      ],
      query
    );
    expect(totals).toMatchObject({ open: 1, closed: 1 });
    // Credit goes to who had it at closing, not to `c`.
    expect(
      people.map(({ userId, open, closed }) => [userId, open, closed])
    ).toEqual([
      ['a', 1, 1],
      ['b', 1, 1],
    ]);
  });

  it('shows one person nothing about others', () => {
    const report = buildReport(
      [
        card({ assigneeIds: ['a', 'b'] }),
        card({ assigneeIds: ['b'], title: 'secret' }),
        card({}),
        closed({ closedAssigneeIds: ['b'], title: 'secret' }),
        closed({ closedAssigneeIds: ['a'] }),
      ],
      { ...query, personId: 'a' }
    );
    expect(report.totals).toMatchObject({ open: 1, closed: 1, unassigned: 0 });
    expect(report.people.map(({ userId }) => userId)).toEqual(['a']);
    expect(JSON.stringify(report)).not.toContain('secret');
  });

  it('lists every local day of the period', () => {
    const { days } = buildReport(
      [closed({ createdAt: at('2027-01-08T00:10:00') })],
      query
    );
    expect(days).toEqual([
      { date: '2027-01-08', created: 1, closed: 0 },
      { date: '2027-01-09', created: 0, closed: 1 },
      { date: '2027-01-10', created: 0, closed: 0 },
    ]);
  });

  it('handles days with a clock change', () => {
    const zone = 'Europe/Berlin';
    const from = Date.parse('2027-03-27T00:00:00+01:00');
    const to = Date.parse('2027-03-30T00:00:00+02:00');
    const { days } = buildReport([closed({ closedAt: to - 1 })], {
      from,
      to,
      zone,
      now: to,
    });
    expect(days.map(({ date, closed }) => [date, closed])).toEqual([
      ['2027-03-27', 0],
      ['2027-03-28', 0],
      ['2027-03-29', 1],
    ]);
  });
});

describe('visibility', () => {
  const doc = (input: object) => ({
    docId: 'd',
    storageId: 'd',
    title: '',
    state: 'active' as const,
    openToAll: true,
    readerIds: [],
    ...input,
  });

  it('asks AFFiNE for docs that exist and remembers roles for deleted ones', () => {
    const person = { id: 'a', role: 'Collaborator' };
    expect(visibleTo([doc({})], new Set(), person)).toEqual([]);
    expect(visibleTo([doc({})], new Set(['d']), person)).toHaveLength(1);
    expect(
      visibleTo([doc({ state: 'deleted' })], new Set(), person)
    ).toHaveLength(1);
    expect(
      visibleTo(
        [doc({ state: 'deleted', openToAll: false })],
        new Set(),
        person
      )
    ).toEqual([]);
  });

  it('keeps private docs from people who are not named', () => {
    const secret = doc({ openToAll: false, readerIds: ['a'] });
    expect(mayRead(secret, { id: 'a', role: 'Collaborator' })).toBe(true);
    expect(mayRead(secret, { id: 'b', role: 'Admin' })).toBe(false);
    expect(mayRead(secret, { id: 'b', role: 'Owner' })).toBe(true);
    expect(mayRead(doc({}), { id: 'b', role: 'External' })).toBe(false);
  });
});
