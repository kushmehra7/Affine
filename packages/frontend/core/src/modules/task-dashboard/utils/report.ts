import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import type { TaskReportClosedCard, TaskReportPerson } from '../types';
import type { CsvCell } from './csv';

dayjs.extend(utc);
dayjs.extend(timezone);

export const EMPTY_VALUE = '—';

export type RangePreset = 7 | 30 | 90;
/** Both days are included, as YYYY-MM-DD. */
export type DayRange = { from: string; to: string };

export function isValidTimezone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value.length > 0;
  } catch {
    return false;
  }
}

export function presetRange(
  days: RangePreset,
  tz: string,
  now: Date = new Date()
): DayRange {
  const today = dayjs(now).tz(tz);
  return {
    from: today.subtract(days - 1, 'day').format('YYYY-MM-DD'),
    to: today.format('YYYY-MM-DD'),
  };
}

/** The server treats `to` as exclusive, so it is the start of the next day. */
export function rangeToInput({ from, to }: DayRange, tz: string) {
  const end = dayjs.utc(to).add(1, 'day').format('YYYY-MM-DD');
  return {
    from: dayjs.tz(`${from}T00:00:00`, tz).toISOString(),
    to: dayjs.tz(`${end}T00:00:00`, tz).toISOString(),
  };
}

export function formatDay(value: string, tz: string) {
  return dayjs(value).tz(tz).format('D MMM YYYY');
}

export function formatHours(hours: number | null | undefined) {
  if (hours === null || hours === undefined) return EMPTY_VALUE;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} d`;
}

export function formatRate(rate: number | null | undefined) {
  if (rate === null || rate === undefined) return EMPTY_VALUE;
  return `${Math.round(rate * 100)}%`;
}

export type PersonSortKey =
  | 'name'
  | 'open'
  | 'closed'
  | 'overdue'
  | 'avgCloseHours'
  | 'onTimeRate';

/** People with no value stay at the bottom in both directions. */
export function sortPeople(
  people: readonly TaskReportPerson[],
  key: PersonSortKey,
  desc: boolean
) {
  const sign = desc ? -1 : 1;
  return [...people].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x == null || y == null) {
      return x == null && y == null ? 0 : x == null ? 1 : -1;
    }
    if (typeof x === 'string' || typeof y === 'string') {
      return sign * String(x).localeCompare(String(y));
    }
    return sign * (x - y);
  });
}

/** One row per closed task, in the order of the headers of the export. */
export const closedCardRows = (
  cards: readonly TaskReportClosedCard[],
  yes: string,
  no: string
): CsvCell[][] =>
  cards.map(card => [
    card.title,
    card.assigneeNames.join('; '),
    card.priority,
    card.previousStatus,
    card.closedAt,
    card.closeHours,
    card.onTime == null ? null : card.onTime ? yes : no,
    card.deleted ? yes : no,
  ]);
