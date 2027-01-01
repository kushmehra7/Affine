import { createIdentifier } from '@blocksuite/global/di';
import {
  computed,
  effect,
  type Signal,
  signal,
  untracked,
} from '@preact/signals-core';

import { ungroups } from '../../core/group-by/define.js';
import type { Group } from '../../core/group-by/trait.js';
import type { KanbanSingleView } from './kanban-view-manager.js';

export type KanbanAutoHide = {
  /** The property the columns belong to. Ignored while grouped by another. */
  propertyId: string;
  /** Group keys. Empty when the setting is off. */
  columns: string[];
  hours: number;
};

/** For cards without a recorded time: group key -> row id -> first seen. */
export type KanbanAutoHideSeen = Record<string, Record<string, number>>;

export const AUTO_HIDE_DEFAULT_HOURS = 24;
export const AUTO_HIDE_MAX_HOURS = 24 * 365;

const HOUR = 60 * 60 * 1000;
const TICK = 30 * 1000;
/** Moves that arrive in the first minute may be old ones being synced. */
const SETTLE = 60 * 1000;

export const parseAutoHideHours = (text: string): number | undefined => {
  const hours = Number(text.trim());
  return Number.isInteger(hours) && hours >= 1 && hours <= AUTO_HIDE_MAX_HOURS
    ? hours
    : undefined;
};

/** Columns for cards without a value have no time, so they cannot be chosen. */
export const canAutoHide = (group: Pick<Group, 'key' | 'value'>) =>
  group.key !== ungroups.key && group.value != null && group.value !== false;

const ShownKey = createIdentifier<Signal<Record<string, boolean>>>(
  'kanban-auto-hide-shown'
);

/** Decides which cards of a board are hidden because they are old. */
export class KanbanAutoHider {
  private readonly now$ = signal(Date.now());

  /** Cards seen moving into a column, by the clock of this device. */
  private readonly arrivals$ = signal<ReadonlyMap<string, number>>(new Map());

  constructor(private readonly view: KanbanSingleView) {}

  /** The setting, if it is on and fits the current grouping. */
  readonly config$ = computed(() => {
    const config = this.view.data$.value?.autoHide;
    if (
      !config?.columns?.length ||
      config.propertyId !== this.view.groupBy$.value?.columnId ||
      !(config.hours > 0)
    ) {
      return;
    }
    return config;
  });

  private enteredAt(rowId: string, propertyId: string, key: string) {
    const recorded = this.view.manager.dataSource.cellEnteredAtGet(
      rowId,
      propertyId,
      key
    );
    if (recorded != null || !this.view.isPersonal$.value) return recorded;
    return this.view.data$.value?.autoHideSeen?.[key]?.[rowId];
  }

  private previous: ReadonlyMap<string, ReadonlySet<string>> = new Map();

  /** The old cards per column. The same object as long as nothing changes. */
  readonly old$ = computed<ReadonlyMap<string, ReadonlySet<string>>>(() => {
    const result = new Map<string, ReadonlySet<string>>();
    const config = this.config$.value;
    if (config) {
      const now = this.now$.value;
      const arrivals = this.arrivals$.value;
      const groups = this.view.groupTrait.groupDataMap$.value;
      for (const key of config.columns) {
        const old = groups?.[key]?.rows.filter(({ rowId }) => {
          const time = this.enteredAt(rowId, config.propertyId, key);
          // Unknown: visible. In the future (clock of someone else): visible.
          return (
            time != null &&
            now - Math.max(time, arrivals.get(`${key}:${rowId}`) ?? 0) >=
              config.hours * HOUR
          );
        });
        if (old?.length) result.set(key, new Set(old.map(row => row.rowId)));
      }
    }
    const same =
      result.size === this.previous.size &&
      [...result].every(([key, rows]) => {
        const before = this.previous.get(key);
        return (
          before?.size === rows.size && [...rows].every(id => before.has(id))
        );
      });
    if (!same) this.previous = result;
    return this.previous;
  });

  private get shown$() {
    return this.view.serviceGetOrCreate(ShownKey, () =>
      signal<Record<string, boolean>>({})
    );
  }

  private shownKey(key: string) {
    return `${this.view.id}:${key}`;
  }

  /** Whether this user chose to see the old cards of a column for now. */
  isShown(key: string) {
    return this.shown$.value[this.shownKey(key)] ?? false;
  }

  setShown(key: string, shown: boolean) {
    this.shown$.value = {
      ...this.shown$.value,
      [this.shownKey(key)]: shown,
    };
  }

  /** Starts the clock of cards in the chosen columns that have no time. */
  private startClocks() {
    const config = this.config$.peek();
    if (!config) return;
    const groups = this.view.groupTrait.groupDataMap$.peek();
    const { dataSource } = this.view.manager;
    const now = Date.now();
    const missing = config.columns.flatMap(key => {
      const rowIds = (groups?.[key]?.rows ?? [])
        .map(row => row.rowId)
        .filter(
          rowId =>
            dataSource.cellEnteredAtGet(rowId, config.propertyId, key) == null
        );
      return rowIds.length ? [{ key, rowIds }] : [];
    });

    if (!this.view.isPersonal$.peek()) {
      for (const { key, rowIds } of missing) {
        dataSource.cellEnteredAtStart(rowIds, config.propertyId, key, now);
      }
      return;
    }

    // A personal view must not change the document, so it keeps its own notes.
    const seen = this.view.data$.peek()?.autoHideSeen ?? {};
    const next: KanbanAutoHideSeen = Object.fromEntries(
      missing.map(({ key, rowIds }) => [
        key,
        Object.fromEntries(
          rowIds.map(rowId => [rowId, seen[key]?.[rowId] ?? now])
        ),
      ])
    );
    const flat = (value: KanbanAutoHideSeen) =>
      Object.entries(value)
        .flatMap(([key, rows]) => Object.keys(rows).map(id => `${key}:${id}`))
        .sort()
        .join();
    if (flat(seen) !== flat(next)) {
      this.view.dataUpdate(() => ({ autoHideSeen: next }));
    }
  }

  /**
   * Keeps the time up to date while the board is on screen. `delay` spreads the
   * first write of several people who have the same board open.
   */
  start(delay = () => 1000 + Math.random() * 4000): () => void {
    const startedAt = Date.now();
    this.now$.value = startedAt;
    const interval = setInterval(() => {
      this.now$.value = Date.now();
    }, TICK);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let before: Map<string, Set<string>> | undefined;
    const stop = effect(() => {
      const config = this.config$.value;
      const groups = this.view.groupTrait.groupDataMap$.value;
      if (!config || !groups) {
        before = undefined;
        return;
      }
      let missing = false;
      const current = new Map(
        Object.entries(groups).map(([key, group]) => [
          key,
          new Set(group.rows.map(row => row.rowId)),
        ])
      );
      const arrived: string[] = [];
      for (const key of config.columns) {
        for (const rowId of current.get(key) ?? []) {
          missing ||=
            this.view.manager.dataSource.cellEnteredAtGet(
              rowId,
              config.propertyId,
              key
            ) == null;
          if (
            before &&
            !before.get(key)?.has(rowId) &&
            [...before.values()].some(rows => rows.has(rowId))
          ) {
            arrived.push(`${key}:${rowId}`);
          }
        }
      }
      before = current;

      const now = Date.now();
      if (arrived.length && now - startedAt >= SETTLE) {
        // A card never disappears at the moment it is moved, whatever the clock
        // of the person who moved it says.
        this.arrivals$.value = new Map([
          ...untracked(() => this.arrivals$.value),
          ...arrived.map(id => [id, now] as const),
        ]);
      }
      if ((missing || this.view.isPersonal$.value) && timer === undefined) {
        timer = setTimeout(() => {
          timer = undefined;
          this.startClocks();
        }, delay());
      }
    });

    return () => {
      stop();
      clearInterval(interval);
      clearTimeout(timer);
    };
  }
}
