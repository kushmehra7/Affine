import { DateTime } from 'luxon';

export type SummaryKind = 'morning' | 'evening';

export interface Schedule {
  timezone: string;
  morningTime: string;
  eveningTime: string;
  morningEnabled: boolean;
  eveningEnabled: boolean;
  /** Without summaries. 1 is Monday, 7 is Sunday. Empty: every day. */
  daysOff: number[];
  /** Switching on or changing the schedule never sends what is already past. */
  changedAt: number;
}

/** After a restart a summary is still sent, but not hours later. */
const GRACE_HOURS = 2;

export const isTime = (value: string) =>
  /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export const isTimezone = (value: string) =>
  value.length <= 64 && DateTime.local({ zone: value }).isValid;

/** Summaries that are due now, with the local day they belong to. */
export function dueSummaries(
  schedule: Schedule,
  now: number
): { kind: SummaryKind; localDate: string }[] {
  const local = DateTime.fromMillis(now, { zone: schedule.timezone });
  const slots = [
    ['morning', schedule.morningTime, schedule.morningEnabled],
    ['evening', schedule.eveningTime, schedule.eveningEnabled],
  ] as const;
  // Yesterday too: a slot at 23:30 may be sent after midnight.
  return [local.minus({ days: 1 }), local].flatMap(day =>
    slots.flatMap(([kind, time, enabled]) => {
      const [hour, minute] = time.split(':').map(Number);
      const at = day.startOf('day').set({ hour, minute });
      const due =
        enabled &&
        !schedule.daysOff.includes(at.weekday) &&
        at.toMillis() <= now &&
        now < at.plus({ hours: GRACE_HOURS }).toMillis() &&
        at.toMillis() >= schedule.changedAt;
      return due ? [{ kind, localDate: at.toISODate()! }] : [];
    })
  );
}
