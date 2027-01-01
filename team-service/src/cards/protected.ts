import { DateTime } from 'luxon';

import type { Member } from '../affine/api.js';
import type { Board, Column } from '../board/read.js';

/** Which columns only the creator of a card may change. */
export interface ProtectedSettings {
  dueDate: boolean;
  names: string[];
}

export interface StoredColumn extends Column {
  role?: 'status' | 'assignees' | 'due';
}

/** An accepted value. The type tells whether the column was converted since. */
export interface Accepted {
  type: string;
  value: unknown;
}

const key = (name: string) => name.trim().toLowerCase();

/**
 * Text and files are left out: the editor changes them letter by letter and
 * cannot ask first. The status is what boards are for.
 */
const PROTECTABLE = new Set([
  'date',
  'select',
  'multi-select',
  'member',
  'number',
  'progress',
  'checkbox',
  'link',
]);

export const storedColumns = (board: Board): StoredColumn[] =>
  board.columns.map(column => ({
    ...column,
    ...(column === board.statusColumn && { role: 'status' as const }),
    ...(column === board.assigneeColumn && { role: 'assignees' as const }),
    ...(column === board.dueColumn && { role: 'due' as const }),
  }));

export const isProtectable = ({ type, role }: StoredColumn) =>
  PROTECTABLE.has(type) && role !== 'status';

export const isProtected = (
  column: StoredColumn,
  { dueDate, names }: ProtectedSettings
) =>
  isProtectable(column) &&
  ((dueDate && column.role === 'due') ||
    names.some(name => key(name) === key(column.name)));

/** "Nothing" is stored in several ways, but it is one value. */
export function normalValue(value: unknown): unknown {
  if (value === undefined || value === '' || value === false) return null;
  if (Array.isArray(value)) return value.length ? value : null;
  return value;
}

export const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(normalValue(a)) === JSON.stringify(normalValue(b));

export const formatDate = (at: number, zone: string) =>
  DateTime.fromMillis(at, { zone, locale: 'en-GB' }).toFormat('d LLL yyyy');

/** A stored value, ready to show. `null` when it is empty. */
export function valueText(
  { type, options }: Pick<Column, 'type' | 'options'>,
  raw: unknown,
  zone: string,
  nameOf: (userId: string) => string
): string | null {
  const value = normalValue(raw);
  if (value === null) return null;
  const option = (id: unknown) =>
    options.find(option => option.id === id)?.name ?? 'Deleted option';
  const list = Array.isArray(value) ? value : [value];
  switch (type) {
    case 'date':
      return typeof value === 'number' ? formatDate(value, zone) : null;
    case 'select':
    case 'multi-select':
      return list.map(option).join(', ');
    case 'member':
      return list.map(id => nameOf(String(id))).join(', ');
    case 'checkbox':
      return 'Yes';
    case 'progress':
      return `${String(value)}%`;
    default:
      return String(value).slice(0, 200);
  }
}

/** What is wrong with a value for this column, if anything. */
export function valueProblem(
  { type, options, name }: Column,
  value: unknown,
  memberIds: Set<string>
): string | undefined {
  if (value === null) return undefined;
  const known = (id: unknown) => options.some(option => option.id === id);
  const all = (check: (item: unknown) => boolean) =>
    Array.isArray(value) && value.length <= 100 && value.every(check);
  const ok = {
    date: () =>
      typeof value === 'number' && value > 0 && value < 253402300800000,
    select: () => known(value),
    'multi-select': () => all(known),
    member: () => all(id => typeof id === 'string' && memberIds.has(id)),
    number: () => typeof value === 'number' && Number.isFinite(value),
    progress: () => typeof value === 'number' && value >= 0 && value <= 100,
    checkbox: () => typeof value === 'boolean',
    link: () => typeof value === 'string' && value.length <= 2000,
  }[type];
  return ok?.() ? undefined : `This is not a value for ${name}.`;
}

/** The creator, or the owner and service admins when that is nobody here. */
export function decidersOf(
  creatorId: string | null,
  members: Pick<Member, 'id' | 'role'>[],
  adminIds: string[]
): string[] {
  if (creatorId && members.some(({ id }) => id === creatorId))
    return [creatorId];
  return members
    .filter(
      ({ id, role }) =>
        role === 'Owner' || (role !== 'External' && adminIds.includes(id))
    )
    .map(({ id }) => id);
}
