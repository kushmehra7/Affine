import { createIdentifier } from '@blocksuite/global/di';
import type { ReadonlySignal } from '@preact/signals-core';

import type { DataViewDataType } from '../view/data-view.js';

/**
 * The views of one database that only the current user sees. They are kept by
 * the app and never written to the document.
 */
export interface PersonalViewStore {
  /** False while there is no user to keep views for, e.g. after signing out. */
  available$: ReadonlySignal<boolean>;
  /** Whether the stored views were loaded. */
  ready$: ReadonlySignal<boolean>;
  /** In display order. Empty while not available. */
  views$: ReadonlySignal<DataViewDataType[]>;
  /** Adds the view at the end, or replaces the one with the same id. */
  save(view: DataViewDataType): void;
  delete(viewId: string): void;
  reorder(viewIds: string[]): void;

  /** The view, shared or personal, that this user selected last. */
  lastViewId$: ReadonlySignal<string | undefined>;
  setLastViewId(viewId: string): void;
}

export interface PersonalViewProvider {
  open(database: { docId: string; blockId: string }): PersonalViewStore;
}

export const PersonalViewProvider = createIdentifier<PersonalViewProvider>(
  'data-view-personal-view-provider'
);
