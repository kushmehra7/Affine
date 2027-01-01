import { describe, expect, test } from 'vitest';

import type { TaskReportPerson } from '../types';
import { toCsv, toCsvCell } from './csv';
import {
  closedCardRows,
  EMPTY_VALUE,
  formatHours,
  formatRate,
  isValidTimezone,
  presetRange,
  rangeToInput,
  sortPeople,
} from './report';

describe('csv', () => {
  test.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1'])(
    'guards %j',
    value => {
      expect(toCsvCell(value).replace(/^"/, '').startsWith("'")).toBe(true);
    }
  );

  test('quotes after guarding, and keeps plain values and blanks', () => {
    expect(toCsvCell('=A1,"x"')).toBe('"\'=A1,""x"""');
    expect(
      toCsv([
        ['a', 0, null],
        ['b-c', 1.5, undefined],
      ])
    ).toBe('a,0,\r\nb-c,1.5,');
  });
});

describe('report', () => {
  test('null metrics are a dash and zero stays zero', () => {
    expect(formatHours(null)).toBe(EMPTY_VALUE);
    expect(formatRate(null)).toBe(EMPTY_VALUE);
    expect(formatHours(0)).toBe('0 h');
    expect(formatRate(0)).toBe('0%');
  });

  test('ranges follow the report timezone', () => {
    const now = new Date('2026-12-30T20:00:00Z');
    const range = presetRange(7, 'Asia/Kolkata', now);
    expect(range).toEqual({ from: '2026-12-25', to: '2026-12-31' });
    expect(rangeToInput(range, 'Asia/Kolkata')).toEqual({
      from: '2026-12-24T18:30:00.000Z',
      to: '2026-12-31T18:30:00.000Z',
    });
    // the day the clocks go back has 25 hours
    expect(
      rangeToInput({ from: '2026-10-25', to: '2026-10-25' }, 'Europe/London')
    ).toEqual({
      from: '2026-10-24T23:00:00.000Z',
      to: '2026-10-26T00:00:00.000Z',
    });
    expect(isValidTimezone('Mars/Base')).toBe(false);
  });

  test('missing values sort last both ways', () => {
    const people = [null, 2, 5].map((avgCloseHours, i) => ({
      userId: String(i),
      name: `p${i}`,
      avgCloseHours,
    })) as TaskReportPerson[];
    const ids = (desc: boolean) =>
      sortPeople(people, 'avgCloseHours', desc).map(p => p.userId);
    expect(ids(false)).toEqual(['1', '2', '0']);
    expect(ids(true)).toEqual(['2', '1', '0']);
  });
});

test('the export has names, priority and previous status, and stays safe', () => {
  const card = {
    docId: 'd',
    cardId: 'c',
    title: 'Paint the fence',
    assigneeIds: ['u1', 'name:Robin Sample'],
    assigneeNames: ['=Kim()', 'Robin Sample'],
    priority: '+High',
    previousStatus: '@Review',
    deleted: false,
    closedAt: '2026-01-02T00:00:00Z',
    closeHours: 3,
    onTime: true,
  };
  expect(toCsv(closedCardRows([card], 'Yes', 'No'))).toBe(
    "Paint the fence,'=Kim(); Robin Sample,'+High,'@Review,2026-01-02T00:00:00Z,3,Yes,No"
  );
  expect(
    closedCardRows([{ ...card, priority: null, onTime: null }], 'Yes', 'No')[0]
  ).toEqual([
    'Paint the fence',
    '=Kim(); Robin Sample',
    null,
    '@Review',
    '2026-01-02T00:00:00Z',
    3,
    null,
    'No',
  ]);
});
