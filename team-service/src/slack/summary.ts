import { isHighPriority, priorityRank } from '../board/columns.js';
import type { SummaryKind } from './schedule.js';
import { dayOf } from './text.js';

export type ChannelShows = 'high' | 'all';

export interface SummaryCard {
  docId: string;
  cardId: string;
  title: string;
  status: string | null;
  /** Place of the status on the board. */
  statusRank: number;
  priority: string | null;
  progress: number | null;
  assigneeIds: string[];
  due: number | null;
  done: boolean;
  deleted: boolean;
  createdAt: number | null;
  closedAt: number | null;
  closedAssigneeIds: string[];
  closedFrom: string | null;
}

const byUrgency = (a: SummaryCard, b: SummaryCard) =>
  priorityRank(a.priority) - priorityRank(b.priority) ||
  a.statusRank - b.statusRank ||
  (b.progress ?? 0) - (a.progress ?? 0) ||
  (a.due ?? Infinity) - (b.due ?? Infinity) ||
  (a.title < b.title ? -1 : 1);

/**
 * What a summary is about, for the tables and for the plain text. `reader` is
 * set for a personal one. Nothing to tell gives `null`.
 */
export function selectSummary(
  cards: SummaryCard[],
  context: {
    zone: string;
    now: number;
    kind: SummaryKind;
    channelShows: ChannelShows;
  },
  reader?: string
) {
  const { zone, now, kind } = context;
  const today = dayOf(now, zone);
  const isToday = (at: number | null) =>
    at !== null && dayOf(at, zone) === today;
  const mine = (ids: string[]) => !reader || ids.includes(reader);

  const open = cards
    .filter(card => !card.done && !card.deleted && mine(card.assigneeIds))
    .sort(byUrgency);
  const closed = cards
    .filter(card => isToday(card.closedAt) && mine(card.closedAssigneeIds))
    .sort((a, b) => b.closedAt! - a.closedAt!);
  if (reader && !open.length && !(kind === 'evening' && closed.length)) {
    return null;
  }

  // Where nobody uses priorities, "High only" would hide everything.
  const usesPriority = open.some(({ priority }) => priority !== null);
  const highOnly = !reader && context.channelShows === 'high' && usesPriority;
  const shown = highOnly
    ? open.filter(({ priority }) => isHighPriority(priority))
    : open;
  const byDue = [...open].sort(
    (a, b) => (a.due ?? Infinity) - (b.due ?? Infinity)
  );
  return {
    open,
    /** Open cards to name. The others are only counted. */
    shown,
    highOnly,
    closed,
    created: cards.filter(
      card => isToday(card.createdAt) && mine(card.assigneeIds)
    ).length,
    overdue: byDue.filter(
      ({ due }) => due !== null && dayOf(due, zone) < today
    ),
    dueToday: byDue.filter(({ due }) => isToday(due)),
    unassigned: open.filter(({ assigneeIds }) => !assigneeIds.length).length,
  };
}

export type Summary = NonNullable<ReturnType<typeof selectSummary>>;

/** Open cards per person, most first. `null` stands for nobody. */
export function perPerson(cards: SummaryCard[]) {
  const people = new Map<string | null, SummaryCard[]>();
  for (const card of cards) {
    for (const id of card.assigneeIds.length ? card.assigneeIds : [null]) {
      people.set(id, [...(people.get(id) ?? []), card]);
    }
  }
  return [...people].sort(
    ([a, first], [b, second]) =>
      Number(a === null) - Number(b === null) || second.length - first.length
  );
}
