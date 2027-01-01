import type { OutboxCard } from '../tracker/store.js';
import type { StoredColumn } from './protected.js';

/** One difference as it is stored in the history. */
export interface FieldChange {
  field: string;
  kind: 'text' | 'people' | 'date';
  from: string | string[] | number | null;
  to: string | string[] | number | null;
}

const label = (columns: StoredColumn[], role: StoredColumn['role']) =>
  columns.find(column => column.role === role)?.name;

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every(item => b.includes(item));

/**
 * What changed on a card. Renaming, converting or removing a column changes
 * the board, not every card on it, so that is left out.
 */
export function cardChanges(
  before: OutboxCard,
  after: OutboxCard,
  columnsBefore: StoredColumn[],
  columns: StoredColumn[]
): FieldChange[] {
  const changes: FieldChange[] = [];
  const add = (
    field: string,
    kind: FieldChange['kind'],
    from: FieldChange['from'],
    to: FieldChange['to']
  ) => changes.push({ field, kind, from, to });
  if (before.title !== after.title)
    add('Title', 'text', before.title || null, after.title || null);
  if (before.status !== after.status)
    add(
      label(columns, 'status') || 'Status',
      'text',
      before.status,
      after.status
    );
  if (!sameList(before.assigneeIds, after.assigneeIds)) {
    add(
      label(columns, 'assignees') || 'Assignees',
      'people',
      before.assigneeIds,
      after.assigneeIds
    );
  }
  if (before.due !== after.due)
    add(label(columns, 'due') || 'Due date', 'date', before.due, after.due);

  const old = new Map(Object.entries(before.fields));
  const now = new Map(Object.entries(after.fields));
  const byId = new Map(columns.map(column => [column.id, column]));
  const renamed = new Map<string, string>();
  for (const column of columnsBefore) {
    const next = byId.get(column.id);
    if (!next) old.delete(column.name);
    else if (next.type !== column.type || next.role !== column.role) {
      old.delete(column.name);
      now.delete(next.name);
    } else if (next.name !== column.name && old.has(column.name)) {
      renamed.set(next.name, old.get(column.name)!);
      old.delete(column.name);
    }
  }
  for (const [name, value] of renamed) old.set(name, value);
  for (const name of new Set([...old.keys(), ...now.keys()])) {
    const [from, to] = [old.get(name) ?? null, now.get(name) ?? null];
    if (from !== to) add(name, 'text', from, to);
  }
  return changes;
}
