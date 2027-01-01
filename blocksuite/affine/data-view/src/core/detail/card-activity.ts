import type { UniComponent } from '@blocksuite/affine-shared/types';
import { createIdentifier } from '@blocksuite/global/di';
import type { ReadonlySignal } from '@preact/signals-core';

export interface CardRef {
  docId: string;
  boardId: string;
  cardId: string;
}

type ColumnInfo = { id: string; name: string; type: string };

export interface CardField extends CardRef {
  /** Who created the card, if the card says so. */
  creatorId: string | undefined;
  column: ColumnInfo;
  /** All columns of the board, in order. */
  columns: ColumnInfo[];
}

export interface CardFieldChange extends CardField {
  /** The new value, as it would be stored. */
  value: unknown;
}

/** Comments, history and approvals of cards. The app provides them. */
export interface CardActivityProvider {
  available$: ReadonlySignal<boolean>;
  /** Shown beside the details of a card. */
  panel: UniComponent<CardRef>;
  /**
   * Called before a field is changed. `true` means the change was taken over,
   * for example as a request, and must not be written.
   */
  intercept(change: CardFieldChange): boolean;
  /** Whether a change of this field by this person needs an approval. */
  isLocked(field: CardField): boolean;
}

export const CardActivityProvider = createIdentifier<CardActivityProvider>(
  'data-view-card-activity-provider'
);
