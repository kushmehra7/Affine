import type { InsertToPosition } from '@blocksuite/affine-shared/utils';
import { nanoid } from '@blocksuite/store';
import { computed, type ReadonlySignal, signal } from '@preact/signals-core';

import type { DataSource } from '../data-source/base.js';
import type {
  DataViewDataType,
  DataViewMode,
  ViewMeta,
} from '../view/data-view.js';
import type { SingleView } from './single-view.js';

export interface ViewManager {
  viewMetas: ViewMeta[];
  dataSource: DataSource;
  readonly$: ReadonlySignal<boolean>;
  settingsReadonly$: ReadonlySignal<boolean>;
  /** Whether the user can have views that nobody else sees. */
  personalViewsAvailable$: ReadonlySignal<boolean>;

  currentViewId$: ReadonlySignal<string | undefined>;
  currentView$: ReadonlySignal<SingleView | undefined>;

  setCurrentView(id: string): void;

  /** Shared views, followed by the personal ones. */
  views$: ReadonlySignal<string[]>;

  viewIsPersonal(id: string): boolean;

  viewGet(id: string): SingleView | undefined;

  viewAdd(type: DataViewMode, personal?: boolean): string;

  /** Copies a view into the personal views. Returns the new id. */
  viewSaveAsPersonal(id: string): string | undefined;

  /** Adds a copy of a personal view for everyone and removes the original. */
  viewPublish(id: string): string | undefined;

  viewDelete(id: string): void;

  viewDuplicate(id: string): void;

  viewDataGet(id: string): DataViewDataType | undefined;

  moveTo(id: string, position: InsertToPosition): void;

  viewChangeType(id: string, type: string): void;
}

export class ViewManagerBase implements ViewManager {
  _currentViewId$ = signal<string | undefined>(undefined);

  views$ = computed(() => {
    return this.dataSource.viewDataList$.value.map(data => data.id);
  });

  private _restoredViewId: string | undefined | null = null;

  /** What the user had open last, as it was when the views were loaded. */
  private readonly restoredViewId$ = computed(() => {
    const store = this.dataSource.personalViews;
    if (this._restoredViewId === null && store?.ready$.value) {
      this._restoredViewId = store.lastViewId$.value;
    }
    return this._restoredViewId ?? undefined;
  });

  currentViewId$ = computed(() => {
    const views = this.views$.value;
    // A view can be gone: deleted, unpublished or personal after signing out.
    return (
      [this._currentViewId$.value, this.restoredViewId$.value].find(
        id => id && views.includes(id)
      ) ?? views[0]
    );
  });

  currentView$ = computed(() => {
    const id = this.currentViewId$.value;
    if (!id) return;
    return this.viewGet(id);
  });

  settingsReadonly$ = computed(() => {
    return this.dataSource.settingsReadonly$.value;
  });

  readonly$ = computed(() => {
    return this.dataSource.readonly$.value;
  });

  personalViewsAvailable$ = computed(() => {
    return this.dataSource.personalViews?.available$.value ?? false;
  });

  get viewMetas() {
    return this.dataSource.viewMetas;
  }

  constructor(public dataSource: DataSource) {}

  moveTo(id: string, position: InsertToPosition): void {
    this.dataSource.viewDataMoveTo(id, position);
  }

  setCurrentView(id: string | undefined): void {
    this._currentViewId$.value = id;
    if (id && this.personalViewsAvailable$.peek()) {
      this.dataSource.personalViews?.setLastViewId(id);
    }
  }

  viewIsPersonal(id: string): boolean {
    return this.dataSource.viewIsPersonal(id);
  }

  viewAdd(type: DataViewMode, personal = false): string {
    const meta = this.dataSource.viewMetaGet(type);
    const data = meta.model.defaultData(this, personal);
    const id = this.dataSource.viewDataAdd(
      {
        ...data,
        id: nanoid(),
        name: meta.model.defaultName,
        mode: type,
      },
      personal
    );
    this.setCurrentView(id);
    return id;
  }

  viewSaveAsPersonal(id: string): string | undefined {
    const data = this.viewDataGet(id);
    if (!data || !this.personalViewsAvailable$.value) return;
    const newId = this.dataSource.viewDataAdd({ ...data, id: nanoid() }, true);
    this.setCurrentView(newId);
    return newId;
  }

  viewPublish(id: string): string | undefined {
    const data = this.viewDataGet(id);
    if (!data || !this.viewIsPersonal(id) || this.settingsReadonly$.value) {
      return;
    }
    // `autoHideSeen` holds notes of a personal board, see `KanbanAutoHider`.
    const { autoHideSeen: _, ...shared } = data as DataViewDataType & {
      autoHideSeen?: unknown;
    };
    const newId = this.dataSource.viewDataAdd({ ...shared, id: nanoid() });
    // Keep the original if the shared view could not be added.
    if (!this.viewDataGet(newId) || this.viewIsPersonal(newId)) return;
    this.dataSource.viewDataDelete(id);
    this.setCurrentView(newId);
    return newId;
  }

  viewChangeType(id: string, type: string): void {
    const from = this.viewGet(id)?.type;
    const meta = this.dataSource.viewMetaGet(type);
    this.dataSource.viewDataUpdate(id, old => {
      let data = {
        ...meta.model.defaultData(this, this.viewIsPersonal(id)),
        id: old.id,
        name: old.name,
        mode: type,
      };
      const convertFunction = this.dataSource.viewConverts.find(
        v => v.from === from && v.to === type
      );
      if (convertFunction) {
        data = {
          ...data,
          ...convertFunction.convert(old),
        };
      }
      return data;
    });
  }

  viewDataGet(id: string): DataViewDataType | undefined {
    return this.dataSource.viewDataGet(id);
  }

  viewDelete(id: string): void {
    this.dataSource.viewDataDelete(id);
    this.setCurrentView(this.views$.value[0]);
  }

  viewDuplicate(id: string): void {
    const newId = this.dataSource.viewDataDuplicate(id);
    this.setCurrentView(newId);
  }

  viewGet(id: string): SingleView | undefined {
    const meta = this.dataSource.viewMetaGetById(id);
    if (!meta) return;
    return new meta.model.dataViewManager(this, id);
  }
}
