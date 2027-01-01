import type {
  PersonalViewProvider,
  PersonalViewStore,
} from '@blocksuite/affine/blocks/database';
import { computed, type ReadonlySignal } from '@preact/signals-core';

type ViewData = PersonalViewStore['views$']['value'][number];

/** The user's own key-value records, see `createPersonalViewRecords`. */
export interface PersonalViewRecords {
  available$: ReadonlySignal<boolean>;
  ready$: ReadonlySignal<boolean>;
  records$: ReadonlySignal<readonly { key: string; value: unknown }[]>;
  put(key: string, value: object): void;
  remove(key: string): void;
}

/** One record per view, so that edits on two devices do not collide. */
interface ViewRecord {
  order: number;
  view: ViewData;
}

const isViewRecord = (value: unknown): value is ViewRecord => {
  const record = value as Partial<ViewRecord> | null | undefined;
  return (
    typeof record?.order === 'number' &&
    typeof record.view?.id === 'string' &&
    typeof record.view.name === 'string' &&
    typeof record.view.mode === 'string'
  );
};

const openStore = (
  source: PersonalViewRecords,
  docId: string,
  blockId: string
): PersonalViewStore => {
  const viewPrefix = `personalView:${docId}:${blockId}:`;
  const lastViewKey = `lastView:${docId}:${blockId}`;

  const stored$ = computed(() =>
    source.available$.value
      ? source.records$.value
          .filter(({ key }) => key.startsWith(viewPrefix))
          .map(({ value }) => value)
          .filter(isViewRecord)
          .sort(
            (a, b) =>
              a.order - b.order ||
              (a.view.id < b.view.id ? -1 : a.view.id > b.view.id ? 1 : 0)
          )
      : []
  );
  const put = (view: ViewData, order: number) => {
    if (!source.available$.peek()) return;
    // A copy without `undefined` and without links to the shared document.
    source.put(viewPrefix + view.id, {
      order,
      view: JSON.parse(JSON.stringify(view)),
    });
  };

  return {
    available$: source.available$,
    ready$: source.ready$,
    views$: computed(() => stored$.value.map(record => record.view)),
    save: view => {
      const stored = stored$.peek();
      const old = stored.find(record => record.view.id === view.id);
      put(view, old?.order ?? (stored.at(-1)?.order ?? 0) + 1);
    },
    delete: viewId => {
      if (source.available$.peek()) source.remove(viewPrefix + viewId);
    },
    reorder: viewIds => {
      for (const { view, order } of stored$.peek()) {
        const next = viewIds.indexOf(view.id) + 1;
        if (next && next !== order) put(view, next);
      }
    },
    lastViewId$: computed(() => {
      if (!source.available$.value) return;
      const record = source.records$.value.find(r => r.key === lastViewKey);
      const viewId = (record?.value as { viewId?: unknown } | undefined)
        ?.viewId;
      return typeof viewId === 'string' ? viewId : undefined;
    }),
    setLastViewId: viewId => {
      if (!source.available$.peek()) return;
      const record = source.records$.peek().find(r => r.key === lastViewKey);
      if ((record?.value as { viewId?: unknown })?.viewId === viewId) return;
      source.put(lastViewKey, { viewId });
    },
  };
};

export const createPersonalViewProvider = (
  source: PersonalViewRecords
): PersonalViewProvider => {
  const stores = new Map<string, PersonalViewStore>();
  return {
    open: ({ docId, blockId }) => {
      const key = `${docId}:${blockId}`;
      let store = stores.get(key);
      if (!store) {
        store = openStore(source, docId, blockId);
        stores.set(key, store);
      }
      return store;
    },
  };
};
