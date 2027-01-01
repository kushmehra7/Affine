/** "DeadLine", "dead line" and "DEAD_LINE" are the same words. */
const words = (name: string) =>
  name
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const compact = (name: string) => words(name).join('');

const THING = '(work|task|card|issue|bug|ticket|item)?';
const ASSIGNMENT = new RegExp(
  `^${THING}(assigned(to)?|assignees?|owners?|responsible(person)?|personresponsible)$`
);
const PRIORITY = new RegExp(`^${THING}priority(level)?$`);

/**
 * A list of names only counts as assignees when its whole name says so. "Created
 * by", "Assigned by" or "Reviewer" are people too, but not the ones to notify.
 */
export const isAssignmentName = (name: string) =>
  ASSIGNMENT.test(compact(name));

export const isStatusName = (name: string) =>
  /^(status|state|stage)$/.test(compact(name));

export const isPriorityName = (name: string) => PRIORITY.test(compact(name));

export const isProgressName = (name: string) =>
  /^(progress|percentcomplete|percentdone|completion)$/.test(compact(name));

export const isDueName = (name: string) =>
  words(name).includes('due') || /deadline|^duedate/.test(compact(name));

/** Unknown words come after Low, no priority comes last. */
export function priorityRank(priority: string | null): number {
  if (priority === null) return 6;
  const word = compact(priority).replace(/priority$/, '');
  if (/^(urgent|critical|highest|blocker)$/.test(word)) return 0;
  if (word === 'high') return 1;
  if (/^(mid|medium|normal)$/.test(word)) return 2;
  if (word === 'low') return 3;
  if (word === 'lowest') return 4;
  return 5;
}

export const isHighPriority = (priority: string | null) =>
  priorityRank(priority) <= 1;
