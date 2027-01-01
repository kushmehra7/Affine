import {
  insertPositionToIndex,
  type InsertToPosition,
} from '@blocksuite/affine-shared/utils';
import { computed } from '@preact/signals-core';

import { evalFilter } from '../../core/filter/eval.js';
import { generateDefaultValues } from '../../core/filter/generate-default-values.js';
import { FilterTrait, filterTraitKey } from '../../core/filter/trait.js';
import type { FilterGroup } from '../../core/filter/types.js';
import { emptyFilterGroup } from '../../core/filter/utils.js';
import {
  GroupTrait,
  groupTraitKey,
  sortByManually,
} from '../../core/group-by/trait.js';
import { fromJson } from '../../core/property/utils';
import { SortManager, sortTraitKey } from '../../core/sort/manager.js';
import { PropertyBase } from '../../core/view-manager/property.js';
import type { Row } from '../../core/view-manager/row.js';
import { SingleViewBase } from '../../core/view-manager/single-view.js';
import type { ViewManager } from '../../core/view-manager/view-manager.js';
import {
  AUTO_HIDE_DEFAULT_HOURS,
  type KanbanAutoHide,
  KanbanAutoHider,
} from './auto-hide.js';
import type { KanbanViewColumn, KanbanViewData } from './define.js';
import {
  getKanbanDefaultHideEmpty,
  resolveKanbanGroupBy,
} from './group-by-utils.js';

const materializeColumnsByPropertyIds = (
  columns: KanbanViewColumn[],
  propertyIds: string[],
  hideNew?: (propertyId: string) => boolean
) => {
  const needShow = new Set(propertyIds);
  const orderedColumns: KanbanViewColumn[] = [];

  for (const column of columns) {
    if (needShow.has(column.id)) {
      orderedColumns.push(column);
      needShow.delete(column.id);
    }
  }

  for (const id of needShow) {
    orderedColumns.push(hideNew?.(id) ? { id, hide: true } : { id });
  }

  return orderedColumns;
};

export const materializeKanbanColumns = (
  columns: KanbanViewColumn[],
  propertyIds: string[],
  hideNew?: (propertyId: string) => boolean
) => {
  const nextColumns = materializeColumnsByPropertyIds(
    columns,
    propertyIds,
    hideNew
  );
  const unchanged =
    columns.length === nextColumns.length &&
    columns.every((column, index) => {
      const nextColumn = nextColumns[index];
      return (
        nextColumn != null &&
        column.id === nextColumn.id &&
        column.hide === nextColumn.hide
      );
    });

  return unchanged ? columns : nextColumns;
};

export class KanbanSingleView extends SingleViewBase<KanbanViewData> {
  propertiesRaw$ = computed(() => {
    const needShow = new Set(this.dataSource.properties$.value);
    const result: string[] = [];
    this.data$.value?.columns.forEach(v => {
      if (needShow.has(v.id)) {
        result.push(v.id);
        needShow.delete(v.id);
      }
    });
    result.push(...needShow);
    return result.map(id => this.propertyGetOrCreate(id));
  });

  properties$ = computed(() => {
    return this.propertiesRaw$.value.filter(property => !property.hide$.value);
  });

  detailProperties$ = computed(() => {
    return this.propertiesRaw$.value.filter(
      property => property.type$.value !== 'title'
    );
  });

  filter$ = computed(() => {
    return this.data$.value?.filter ?? emptyFilterGroup;
  });

  private readonly sortList$ = computed(() => {
    return this.data$.value?.sort;
  });

  private readonly sortManager = this.traitSet(
    sortTraitKey,
    new SortManager(this.sortList$, this, {
      setSortList: sortList => {
        this.dataUpdate(data => ({ sort: { ...data.sort, ...sortList } }));
      },
    })
  );

  filterTrait = this.traitSet(
    filterTraitKey,
    new FilterTrait(this.filter$, this, {
      filterSet: filter => {
        this.dataUpdate(() => {
          return {
            filter,
          };
        });
      },
    })
  );

  groupBy$ = computed(() => {
    let groupBy = this.data$.value?.groupBy;
    if (groupBy && !this.dataSource.propertyTypeGet(groupBy.columnId)) {
      // The property was deleted. Do not store the replacement: the view may be
      // shared, and undo can bring the property back.
      groupBy =
        resolveKanbanGroupBy(this.dataSource, groupBy, false) ?? groupBy;
    }
    if (!groupBy || groupBy.hideEmpty != null) {
      return groupBy;
    }
    return {
      ...groupBy,
      hideEmpty: getKanbanDefaultHideEmpty(groupBy.name),
    };
  });

  readonly autoHider = new KanbanAutoHider(this);

  groupTrait: GroupTrait = this.traitSet(
    groupTraitKey,
    new GroupTrait(this.groupBy$, this, {
      groupBySet: groupBy => {
        const nextGroupBy = resolveKanbanGroupBy(
          this.manager.dataSource,
          groupBy,
          !this.isPersonal$.value
        );
        this.dataUpdate(() => {
          return {
            groupBy: nextGroupBy,
          };
        });
      },
      sortGroup: (ids, asc) => {
        const sorted = sortByManually(
          ids,
          v => v,
          this.view?.groupProperties.map(v => v.key) ?? []
        );
        // If descending order is requested, reverse the sorted array
        return asc === false ? sorted.reverse() : sorted;
      },
      sortRow: (key, rows) => {
        if (this.sortManager.hasSort$.value) return rows;
        const property = this.view?.groupProperties.find(v => v.key === key);
        return sortByManually(
          rows,
          v => v.rowId,
          property?.manuallyCardSort ?? []
        );
      },
      oldRows: () =>
        // A search looks at every card.
        this.isSearching$.value ? new Map() : this.autoHider.old$.value,
      oldRowsShown: key => this.autoHider.isShown(key),
      setOldRowsShown: (key, shown) => this.autoHider.setShown(key, shown),
      changeGroupSort: keys => {
        const map = new Map(this.view?.groupProperties.map(v => [v.key, v]));
        this.dataUpdate(() => {
          return {
            groupProperties: keys.map(key => {
              const property = map.get(key);
              if (property) {
                return property;
              }
              return {
                key,
                hide: false,
                manuallyCardSort: [],
              };
            }),
          };
        });
      },
      changeRowSort: (groupKeys, groupKey, keys) => {
        const map = new Map(this.view?.groupProperties.map(v => [v.key, v]));
        this.dataUpdate(() => {
          return {
            groupProperties: groupKeys.map(key => {
              if (key === groupKey) {
                const group = map.get(key);
                return group
                  ? {
                      ...group,
                      manuallyCardSort: keys,
                    }
                  : {
                      key,
                      hide: false,
                      manuallyCardSort: keys,
                    };
              } else {
                return (
                  map.get(key) ?? {
                    key,
                    hide: false,
                    manuallyCardSort: [],
                  }
                );
              }
            }),
          };
        });
      },
      changeGroupHide: (key, hide) => {
        this.dataUpdate(() => {
          const list = [...(this.view?.groupProperties ?? [])];
          const idx = list.findIndex(g => g.key === key);
          if (idx >= 0) {
            const target = list[idx];
            if (!target) {
              return { groupProperties: list };
            }
            list[idx] = { ...target, hide };
          } else {
            // maintain existing order when inserting a new entry
            const order = (this.groupTrait.groupsDataListAll$.value ?? [])
              .map(g => g?.key)
              .filter((k): k is string => typeof k === 'string');
            let insertPos = 0;
            for (const k of order) {
              if (k === key) break;
              if (list.findIndex(g => g.key === k) !== -1) {
                insertPos++;
              }
            }
            list.splice(insertPos, 0, { key, hide, manuallyCardSort: [] });
          }
          return { groupProperties: list };
        });
      },
    })
  );

  mainProperties$ = computed(() => {
    return (
      this.data$.value?.header ?? {
        titleColumn: this.propertiesRaw$.value.find(
          property => property.type$.value === 'title'
        )?.id,
        iconColumn: 'type',
      }
    );
  });

  readonly$ = computed(() => {
    return this.manager.readonly$.value;
  });

  get columns(): KanbanColumn[] {
    return this.propertiesRaw$.value.filter(property => !property.hide$.value);
  }

  get filter(): FilterGroup {
    return this.view?.filter ?? emptyFilterGroup;
  }

  get header() {
    return this.view?.header;
  }

  get type(): string {
    return this.view?.mode ?? 'kanban';
  }

  private isTitle(propertyId: string) {
    return this.dataSource.propertyTypeGet(propertyId) === 'title';
  }

  completeColumns(data: KanbanViewData) {
    return materializeKanbanColumns(
      data.columns,
      this.dataSource.properties$.value,
      id => !!data.cardFieldsChosen && !this.isTitle(id)
    );
  }

  /** A shared view belongs to every member, so only editors may change it. */
  override dataUpdate(
    updater: (viewData: KanbanViewData) => Partial<KanbanViewData>
  ): void {
    if (this.readonly$.value && !this.isPersonal$.value) {
      return;
    }
    super.dataUpdate(updater);
  }

  /** Changes the setting for the current grouping. */
  autoHideSet(change: Partial<Omit<KanbanAutoHide, 'propertyId'>>) {
    const propertyId = this.groupBy$.value?.columnId;
    if (!propertyId) return;
    this.dataUpdate(({ autoHide }) => ({
      autoHide: {
        hours: autoHide?.hours ?? AUTO_HIDE_DEFAULT_HOURS,
        columns: autoHide?.propertyId === propertyId ? autoHide.columns : [],
        propertyId,
        ...change,
      },
    }));
  }

  /** What one card shows below its title. */
  cardFields(cardId: string): KanbanColumn[] {
    const fields = this.properties$.value.filter(
      ({ id }) => !this.isInHeader(id)
    );
    if (this.data$.value?.showEmptyFields) return fields;
    return fields.filter(field => {
      const cell = field.cellGetOrCreate(cardId);
      const value = cell.jsonValue$.value;
      const isBlank =
        cell.isEmpty$.value ||
        // Some types, like dates, call nothing at all not empty.
        value == null ||
        value === '' ||
        // A bar at zero says as little as no bar.
        (field.type$.value === 'progress' && !cell.value$.value);
      return (
        !isBlank ||
        !!field.meta$.value?.config.showEmptyOnCard?.({
          rowId: cardId,
          dataSource: this.dataSource,
        })
      );
    });
  }

  showEmptyFieldsSet(show: boolean) {
    this.dataUpdate(() => ({ showEmptyFields: show }));
  }

  /** Shows or hides one field on every card of this view. */
  cardFieldHideSet(propertyId: string, hide: boolean) {
    if (this.isTitle(propertyId)) {
      return;
    }
    this.dataUpdate(data => ({
      cardFieldsChosen: true,
      columns: this.completeColumns(data).map(column =>
        column.id === propertyId ? { ...column, hide } : column
      ),
    }));
  }

  /**
   * Shows or hides every field except the title. Showing everything also makes
   * properties added later visible again.
   */
  cardFieldsHideAll(hide: boolean) {
    this.dataUpdate(data => ({
      cardFieldsChosen: hide,
      columns: this.completeColumns(data).map(column =>
        this.isTitle(column.id) ? column : { ...column, hide }
      ),
    }));
  }

  private materializeColumns() {
    const view = this.view;
    // Not in a page that is only read: it may be an old version of it, and the
    // columns of a personal view must not be cut down to that.
    if (!view || this.settingsReadonly$.value) {
      return;
    }

    const nextColumns = this.completeColumns(view);
    if (nextColumns === view.columns) {
      return;
    }

    this.dataUpdate(() => ({ columns: nextColumns }));
  }

  get view() {
    return this.data$.value;
  }

  addCard(position: InsertToPosition, group: string) {
    const id = this.rowAdd(position);
    this.groupTrait.addToGroup(id, group);

    const filter = this.filter$.value;
    if (filter.conditions.length > 0) {
      const defaultValues = generateDefaultValues(filter, this.vars$.value);
      Object.entries(defaultValues).forEach(([propertyId, jsonValue]) => {
        const property = this.propertyGetOrCreate(propertyId);
        const propertyMeta = property.meta$.value;
        if (!propertyMeta) {
          return;
        }
        const value = fromJson(propertyMeta.config, {
          value: jsonValue,
          data: property.data$.value,
          dataSource: this.dataSource,
        });
        this.cellGetOrCreate(id, propertyId).valueSet(value);
      });
    }

    return id;
  }

  getHeaderCover(_rowId: string): KanbanColumn | undefined {
    const columnId = this.view?.header.coverColumn;
    if (!columnId) {
      return;
    }
    return this.propertyGetOrCreate(columnId);
  }

  getHeaderIcon(_rowId: string): KanbanColumn | undefined {
    const columnId = this.view?.header.iconColumn;
    if (!columnId) {
      return;
    }
    return this.propertyGetOrCreate(columnId);
  }

  getHeaderTitle(_rowId: string): KanbanColumn | undefined {
    const columnId = this.view?.header.titleColumn;
    if (!columnId) {
      return;
    }
    return this.propertyGetOrCreate(columnId);
  }

  hasHeader(_rowId: string): boolean {
    const hd = this.view?.header;
    if (!hd) {
      return false;
    }
    return !!hd.titleColumn || !!hd.iconColumn || !!hd.coverColumn;
  }

  isInHeader(columnId: string) {
    const hd = this.view?.header;
    if (!hd) {
      return false;
    }
    return (
      hd.titleColumn === columnId ||
      hd.iconColumn === columnId ||
      hd.coverColumn === columnId
    );
  }

  isShow(rowId: string): boolean {
    if (this.filter$.value?.conditions.length) {
      const rowMap = Object.fromEntries(
        this.propertiesRaw$.value.map(column => [
          column.id,
          column.cellGetOrCreate(rowId).jsonValue$.value,
        ])
      );
      return evalFilter(this.filter$.value, rowMap);
    }
    return true;
  }

  protected override rowsMapping(rows: Row[]): Row[] {
    return this.sortManager.sort(super.rowsMapping(rows));
  }

  propertyGetOrCreate(columnId: string): KanbanColumn {
    return new KanbanColumn(this, columnId);
  }

  constructor(viewManager: ViewManager, viewId: string) {
    super(viewManager, viewId);
    // Materialize view columns on view activation so newly added properties
    // can participate in hide/order operations in kanban.
    this.materializeColumns();
  }
}

type KanbanColumnData = KanbanViewData['columns'][number];
export class KanbanColumn extends PropertyBase {
  override move(position: InsertToPosition): void {
    this.kanbanView.dataUpdate(view => {
      const columns = [...this.kanbanView.completeColumns(view)];
      const columnIndex = columns.findIndex(v => v.id === this.id);
      if (columnIndex < 0) {
        return {};
      }
      const [column] = columns.splice(columnIndex, 1);
      if (!column) {
        return {};
      }
      const index = insertPositionToIndex(position, columns);
      columns.splice(index, 0, column);
      return {
        columns,
      };
    });
  }

  override hideSet(hide: boolean): void {
    this.kanbanView.cardFieldHideSet(this.id, hide);
  }
  hide$ = computed(() => {
    if (this.type$.value === 'title') {
      return false;
    }
    const viewData = this.viewData$.value;
    if (viewData?.hide != null) {
      return viewData.hide;
    }
    // Added after the card fields were chosen and not stored in the view yet.
    if (!viewData && this.kanbanView.data$.value?.cardFieldsChosen) {
      return true;
    }
    const defaultShow = this.meta$.value?.config.fixed?.defaultShow;
    if (defaultShow != null) {
      return !defaultShow;
    }
    return false;
  });

  viewData$ = computed(() => {
    return this.kanbanView.data$.value?.columns.find(v => v.id === this.id);
  });

  viewDataUpdate(
    updater: (viewData: KanbanColumnData) => Partial<KanbanColumnData>
  ): void {
    this.kanbanView.dataUpdate(data => {
      return {
        ...data,
        columns: data.columns.map(v =>
          v.id === this.id ? { ...v, ...updater(v) } : v
        ),
      };
    });
  }

  constructor(
    private readonly kanbanView: KanbanSingleView,
    columnId: string
  ) {
    super(kanbanView, columnId);
  }
}
