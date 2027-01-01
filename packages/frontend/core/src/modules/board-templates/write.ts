import { NoteDisplayMode } from '@blocksuite/affine/model';
import { type Store, Text } from '@blocksuite/affine/store';

import type { buildBoard } from './build';

/** Writes the whole board into an empty doc in one transaction, or throws. */
export const writeBoard = (
  store: Store,
  title: string,
  { rows, database }: ReturnType<typeof buildBoard>
) => {
  const blockIds: string[] = [];
  let failure: unknown;
  store.transact(() => {
    const add = (flavour: string, props: object, parent?: string) => {
      const id = store.addBlock(flavour, props, parent);
      blockIds.push(id);
      return id;
    };
    try {
      const page = add('affine:page', { title: new Text(title) });
      add('affine:surface', {}, page);
      const note = add(
        'affine:note',
        { displayMode: NoteDisplayMode.DocAndEdgeless },
        page
      );
      const databaseId = add(
        'affine:database',
        { title: new Text(title), ...database },
        note
      );
      for (const row of rows) {
        add(
          'affine:paragraph',
          { id: row.id, type: 'text', text: new Text(row.title) },
          databaseId
        );
      }
    } catch (error) {
      failure = error;
    }
  });
  // `transact` logs errors instead of throwing them, so check the result.
  if (failure) throw failure;
  if (
    new Set(blockIds).size !== blockIds.length ||
    blockIds.some(id => !store.getBlock(id))
  ) {
    throw new Error('The board was not created completely');
  }
  store.history.undoManager.clear();
};
