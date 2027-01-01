import type { TeamMe } from '../team-service';

export interface BoardColumn {
  id: string;
  name: string;
  type: string;
}

// The next three functions must give the same answers as the service: see
// `isDueName` in team-service/src/board/columns.ts and `findDueColumn` in
// team-service/src/board/read.ts.

/** "DeadLine", "dead line" and "DEAD_LINE" are the same words. */
const words = (name: string) =>
  name
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export const isDueName = (name: string) =>
  words(name).includes('due') || /deadline|^duedate/.test(words(name).join(''));

export const findDueColumn = <T extends BoardColumn>(columns: T[]) => {
  const dates = columns.filter(({ type }) => type === 'date');
  return (
    dates.find(({ name }) => isDueName(name)) ??
    (dates.length === 1 && /^date$/i.test(dates[0].name.trim())
      ? dates[0]
      : undefined)
  );
};

/** Edited piece by piece, so there is no single new value to approve. */
const CANNOT_PROTECT = new Set(['rich-text', 'attachment', 'screens']);

const nameKey = (name: string) => name.trim().toLowerCase();

export const isProtected = (
  fields: TeamMe['protectedFields'],
  column: BoardColumn,
  columns: BoardColumn[]
) =>
  !!fields &&
  !CANNOT_PROTECT.has(column.type) &&
  ((fields.dueDate && findDueColumn(columns)?.id === column.id) ||
    fields.names.some(name => nameKey(name) === nameKey(column.name)));

/**
 * Whether this person may change protected fields of a card directly. When its
 * creator left the workspace, admins may too, but only the service knows that.
 */
export const mayChange = (me: TeamMe, creatorId: string | undefined) =>
  creatorId === undefined
    ? me.isOwner || me.isServiceAdmin
    : creatorId === me.userId;
