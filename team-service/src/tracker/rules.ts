/** The part of a card that history and reports are built from. */
export interface Snapshot {
  title: string;
  status: string | null;
  assigneeIds: string[];
  due: number | null;
}

export interface Closure {
  at: number;
  assigneeIds: string[];
  due: number | null;
  /** The status right before. */
  from: string | null;
}

export interface Progress {
  done: boolean;
  status: string | null;
  /** Set only while the card is closed after it was seen open. */
  closure: Closure | null;
}

export type EventType =
  | 'baseline'
  | 'created'
  | 'changed'
  | 'deleted'
  | 'restored';

export interface CardEvent {
  type: EventType;
  at: number;
  snapshot: Snapshot;
}

const normal = (status: string) => status.trim().toLowerCase();

export const isDone = (status: string | null, doneStatuses: string[]) =>
  status !== null && doneStatuses.some(done => normal(done) === normal(status));

/**
 * The one rule for closing, used for live changes and for replaying history.
 *
 * - A card that is done when first seen has no closing: nobody knows when or by
 *   whom it was closed.
 * - Credit and due date are fixed at the moment of closing.
 * - Moving between two done statuses changes nothing.
 * - Reopening removes the closing. Deleting does not.
 */
export function advance(
  before: Progress | null,
  snapshot: Snapshot,
  at: number,
  doneStatuses: string[]
): Progress {
  const { assigneeIds, due, status } = snapshot;
  const done = isDone(status, doneStatuses);
  if (!before || !done) return { done, status, closure: null };
  if (before.done) return { done, status, closure: before.closure };
  const from = before.status;
  return {
    done,
    status,
    closure: { at, assigneeIds: [...assigneeIds], due, from },
  };
}

/** What the history means under another list of done statuses. */
export function replay(events: CardEvent[], doneStatuses: string[]): Progress {
  let progress: Progress | null = null;
  for (const { snapshot, at } of events) {
    progress = advance(progress, snapshot, at, doneStatuses);
  }
  return progress ?? { done: false, status: null, closure: null };
}

/**
 * When a change happened. The time from the board (`claimed`) comes from
 * somebody's computer, so it only counts inside the window in which the change
 * must have happened: after the last look at the card and not in the future.
 */
export const changeTime = (
  claimed: number | null,
  docClock: number,
  lastSeen: number,
  now: number
) => {
  const inside = (value: number) => value >= lastSeen && value <= now;
  if (claimed !== null && inside(claimed)) return claimed;
  return Math.min(Math.max(docClock, lastSeen), now);
};

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every(item => b.includes(item));

export const sameSnapshot = (a: Snapshot, b: Snapshot) =>
  a.title === b.title &&
  a.status === b.status &&
  a.due === b.due &&
  sameList(a.assigneeIds, b.assigneeIds);

export const sameFields = (
  a: Record<string, string>,
  b: Record<string, string>
) => {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every(name => Object.hasOwn(b, name) && a[name] === b[name])
  );
};
