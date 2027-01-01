/**
 * When a card entered its column.
 *
 * The time is stored in the cell that decides the column, next to its value:
 * `cells[rowId][columnId] = { columnId, value, enteredAt: { [groupKey]: ms } }`.
 * The group key is the option id (select, multi-select), the member id, or
 * `'true'` / `'false'` (checkbox). It is written together with the value.
 *
 * Rule for every writer, also outside the editor: replace the whole cell and
 * set `enteredAt` to `nextEnteredAt(oldCell, value, Date.now())`. Writers that
 * do not know the time drop it, because they replace the cell. The time is then
 * unknown and the card stays visible.
 */
export type EnteredAt = Record<string, number>;

/** The columns a card with this value is in. None for an empty value. */
export const groupKeysOfValue = (value: unknown): string[] => {
  if (typeof value === 'boolean') return [`${value}`];
  return (Array.isArray(value) ? value : [value]).filter(
    (key): key is string => typeof key === 'string' && key !== ''
  );
};

export const nextEnteredAt = (
  oldCell: { value?: unknown; enteredAt?: EnteredAt } | null | undefined,
  value: unknown,
  now: number
): EnteredAt | undefined => {
  const oldKeys = new Set(groupKeysOfValue(oldCell?.value));
  const entries = groupKeysOfValue(value).flatMap(key => {
    const time = oldKeys.has(key) ? oldCell?.enteredAt?.[key] : now;
    return time == null ? [] : [[key, time] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
};

/** The recorded time, if it belongs to the column the card is in now. */
export const enteredAtOf = (
  cell: { value?: unknown; enteredAt?: EnteredAt } | null | undefined,
  key: string
): number | undefined => {
  if (!groupKeysOfValue(cell?.value).includes(key)) return;
  const time = cell?.enteredAt?.[key];
  return typeof time === 'number' && Number.isFinite(time) ? time : undefined;
};
