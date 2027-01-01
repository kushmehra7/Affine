import type { DataViewUILogicBase } from '../view/data-view-base.js';
import { sortTraitKey } from './manager.js';

/** In a sorted view the sort decides the order, so moving by hand does nothing. */
export const isOrderedBySort = (
  logic: Pick<DataViewUILogicBase, 'view' | 'root'>
): boolean => {
  if (!logic.view.traitGet(sortTraitKey)?.hasSort$.value) return false;
  logic.root.config.notification.toast(
    'This view is sorted. Remove the sort to change the order by hand.'
  );
  return true;
};
