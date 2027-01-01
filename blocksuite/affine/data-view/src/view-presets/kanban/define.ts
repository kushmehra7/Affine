import { BlockSuiteError, ErrorCode } from '@blocksuite/global/exceptions';

import type { GroupBy, GroupProperty } from '../../core/common/types.js';
import type { FilterGroup } from '../../core/filter/types.js';
import type { Sort } from '../../core/sort/types.js';
import { type BasicViewDataType, viewType } from '../../core/view/data-view.js';
import type { KanbanAutoHide, KanbanAutoHideSeen } from './auto-hide.js';
import { resolveKanbanGroupBy } from './group-by-utils.js';
import { KanbanSingleView } from './kanban-view-manager.js';

export const kanbanViewType = viewType('kanban');

export type KanbanViewColumn = {
  id: string;
  hide?: boolean;
};

type DataType = {
  columns: KanbanViewColumn[];
  /**
   * True once somebody picked which fields appear on the cards of this view.
   * From then on, newly added properties stay off the cards until they are
   * switched on. Missing in older docs, where new properties are shown.
   */
  cardFieldsChosen?: boolean;
  /** Fields without a value take room on the cards too. Missing: they do not. */
  showEmptyFields?: boolean;
  filter: FilterGroup;
  groupBy?: GroupBy;
  sort?: Sort;
  header: {
    titleColumn?: string;
    iconColumn?: string;
    coverColumn?: string;
  };
  groupProperties: GroupProperty[];
  /** Cards that are too long in a column are not shown. Missing: off. */
  autoHide?: KanbanAutoHide;
  /** Only in personal views, see `KanbanAutoHider`. */
  autoHideSeen?: KanbanAutoHideSeen;
};
export type KanbanViewData = BasicViewDataType<
  typeof kanbanViewType.type,
  DataType
>;
export const kanbanViewModel = kanbanViewType.createModel<KanbanViewData>({
  defaultName: 'Kanban View',
  dataViewManager: KanbanSingleView,
  defaultData: (viewManager, personal) => {
    const groupBy = resolveKanbanGroupBy(
      viewManager.dataSource,
      undefined,
      !personal
    );
    if (!groupBy) {
      throw new BlockSuiteError(
        ErrorCode.DatabaseBlockError,
        'no groupable column found'
      );
    }

    const columns = viewManager.dataSource.properties$.value;

    return {
      columns: columns.map(id => ({
        id: id,
      })),
      // Explicit, because changing the view type merges into the old view data.
      cardFieldsChosen: false,
      filter: {
        type: 'group',
        op: 'and',
        conditions: [],
      },
      groupBy,
      header: {
        titleColumn: viewManager.dataSource.properties$.value.find(
          id => viewManager.dataSource.propertyTypeGet(id) === 'title'
        ),
        iconColumn: 'type',
      },
      groupProperties: [],
    };
  },
});
