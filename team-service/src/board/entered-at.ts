/**
 * When a card entered its column, stored next to the value of the cell that
 * decides the column: `{ columnId, value, enteredAt: { [groupKey]: ms } }`.
 *
 * This follows the rule in
 * blocksuite/affine/data-view/src/core/group-by/entered-at.ts (MIT): whoever
 * writes the value replaces the whole cell and keeps the time of the columns
 * the card was already in. The editor uses the time to hide old cards.
 */
export type EnteredAt = Record<string, number>;

const groupKeys = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (key): key is string => typeof key === 'string' && key !== ''
  );

export function nextEnteredAt(
  oldCell: { value?: unknown; enteredAt?: EnteredAt } | undefined,
  value: unknown,
  now: number
): EnteredAt | undefined {
  const before = new Set(groupKeys(oldCell?.value));
  const next = groupKeys(value).flatMap(key => {
    const time = before.has(key) ? oldCell?.enteredAt?.[key] : now;
    return time === undefined ? [] : [[key, time] as const];
  });
  return next.length ? Object.fromEntries(next) : undefined;
}
