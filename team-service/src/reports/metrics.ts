import { DateTime } from 'luxon';

/** One card, limited to docs the reader may open. */
export interface ReportCard {
  docId: string;
  cardId: string;
  title: string;
  status: string | null;
  assigneeIds: string[];
  due: number | null;
  done: boolean;
  /** The card, or the doc it was in, is gone. */
  deleted: boolean;
  createdAt: number | null;
  closedAt: number | null;
  closedAssigneeIds: string[];
  closedDue: number | null;
  /** The status right before it was closed. */
  closedFrom: string | null;
  priority: string | null;
}

export interface ReportQuery {
  /** Inclusive. */
  from: number;
  /** Exclusive. */
  to: number;
  zone: string;
  now: number;
  /** Only this person's cards. */
  personId?: string;
}

const HOUR = 3_600_000;
export const NO_STATUS = 'No status';
export const MAX_CLOSED_CARDS = 1000;

const dayOf = (at: number, zone: string) =>
  DateTime.fromMillis(at, { zone }).toISODate()!;

const average = (values: number[]) =>
  values.length
    ? Math.round(
        (values.reduce((sum, value) => sum + value, 0) / values.length) * 100
      ) / 100
    : null;

const closeHours = (card: ReportCard) =>
  card.closedAt === null || card.createdAt === null
    ? null
    : Math.max(
        0,
        Math.round(((card.closedAt - card.createdAt) / HOUR) * 100) / 100
      );

/** A task is on time until the end of its due day. */
const onTime = (card: ReportCard, zone: string) =>
  card.closedAt === null || card.closedDue === null
    ? null
    : dayOf(card.closedAt, zone) <= dayOf(card.closedDue, zone);

const closingFigures = (closed: ReportCard[], zone: string) => {
  const hours = closed.map(closeHours).filter(value => value !== null);
  const results = closed
    .map(card => onTime(card, zone))
    .filter(value => value !== null);
  return {
    avgCloseHours: average(hours),
    onTimeRate: results.length
      ? Math.round((results.filter(Boolean).length / results.length) * 10_000) /
        10_000
      : null,
  };
};

export function buildReport(all: ReportCard[], query: ReportQuery) {
  const { from, to, zone, now, personId } = query;
  const today = dayOf(now, zone);
  const inPeriod = (at: number | null) => at !== null && at >= from && at < to;
  const has = (ids: string[]) => !personId || ids.includes(personId);

  const current = all.filter(card => !card.deleted && has(card.assigneeIds));
  const open = current.filter(card => !card.done);
  const isOverdue = (card: ReportCard) =>
    card.due !== null && dayOf(card.due, zone) < today;
  const closed = all.filter(
    card => inPeriod(card.closedAt) && has(card.closedAssigneeIds)
  );
  const created = all.filter(
    card => inPeriod(card.createdAt) && has(card.assigneeIds)
  );

  const people = new Map<
    string,
    { open: ReportCard[]; closed: ReportCard[] }
  >();
  const person = (id: string) => {
    const found = people.get(id) ?? { open: [], closed: [] };
    people.set(id, found);
    return found;
  };
  if (personId) person(personId);
  for (const card of open)
    for (const id of card.assigneeIds)
      if (has([id])) person(id).open.push(card);
  for (const card of closed) {
    for (const id of card.closedAssigneeIds)
      if (has([id])) person(id).closed.push(card);
  }

  const days = new Map<string, { created: number; closed: number }>();
  const last = DateTime.fromMillis(to - 1, { zone }).startOf('day');
  for (
    let day = DateTime.fromMillis(from, { zone }).startOf('day');
    day <= last;
    day = day.plus({ days: 1 })
  ) {
    days.set(day.toISODate()!, { created: 0, closed: 0 });
  }
  for (const card of created) days.get(dayOf(card.createdAt!, zone))!.created++;
  for (const card of closed) days.get(dayOf(card.closedAt!, zone))!.closed++;

  const statuses = new Map<string, number>();
  for (const { status } of current) {
    const name = status ?? NO_STATUS;
    statuses.set(name, (statuses.get(name) ?? 0) + 1);
  }

  return {
    totals: {
      open: open.length,
      closed: closed.length,
      created: created.length,
      overdue: open.filter(isOverdue).length,
      unassigned: open.filter(({ assigneeIds }) => !assigneeIds.length).length,
      ...closingFigures(closed, zone),
    },
    people: [...people]
      .map(([userId, cards]) => ({
        userId,
        open: cards.open.length,
        closed: cards.closed.length,
        overdue: cards.open.filter(isOverdue).length,
        ...closingFigures(cards.closed, zone),
      }))
      .sort(
        (a, b) =>
          b.closed - a.closed ||
          b.open - a.open ||
          (a.userId < b.userId ? -1 : 1)
      ),
    days: [...days].map(([date, counts]) => ({ date, ...counts })),
    statuses: [...statuses]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    closedCards: closed
      .sort((a, b) => b.closedAt! - a.closedAt!)
      .slice(0, MAX_CLOSED_CARDS)
      .map(card => ({
        docId: card.docId,
        cardId: card.cardId,
        title: card.title,
        assigneeIds: card.closedAssigneeIds,
        deleted: card.deleted,
        closedAt: new Date(card.closedAt!).toISOString(),
        closeHours: closeHours(card),
        onTime: onTime(card, zone),
        priority: card.priority,
        previousStatus: card.closedFrom,
      })),
  };
}
