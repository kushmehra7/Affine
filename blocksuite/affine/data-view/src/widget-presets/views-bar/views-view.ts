import {
  menu,
  type MenuConfig,
  popFilterableSimpleMenu,
  popMenu,
  type PopupTarget,
  popupTargetFromElement,
} from '@blocksuite/affine-components/context-menu';
import {
  DeleteIcon,
  DuplicateIcon,
  InfoIcon,
  LockIcon,
  MoreHorizontalIcon,
  MoveLeftIcon,
  MoveRightIcon,
  PlusIcon,
  ShareIcon,
} from '@blocksuite/icons/lit';
import { css, html, nothing } from 'lit';
import { property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';

import type { DataViewMode } from '../../core/view/data-view.js';
import { WidgetBase } from '../../core/widget/widget-base.js';

export class DataViewHeaderViews extends WidgetBase {
  static override styles = css`
    data-view-header-views {
      height: 28px;
      display: flex;
      user-select: none;
      gap: 4px;
    }
    data-view-header-views::-webkit-scrollbar-thumb {
      width: 1px;
    }

    .database-view-button {
      height: 100%;
      cursor: pointer;
      padding: 2px 4px;
      border-radius: 4px;
      font-size: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--affine-text-secondary-color);
      white-space: nowrap;
      max-width: 200px;
      min-width: 28px;
    }

    .database-view-button .name {
      align-items: center;
      font-size: 15px;
      line-height: 24px;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
      padding-right: 2px;
    }

    .database-view-button .icon {
      margin-right: 6px;
      display: block;
      flex-shrink: 0;
    }

    .database-view-button .icon svg {
      width: 16px;
      height: 16px;
    }

    .database-view-button.selected {
      color: var(--affine-text-primary-color);
      background-color: var(--affine-hover-color-filled);
    }

    .database-view-personal {
      display: flex;
      flex-shrink: 0;
      margin-left: 4px;
      font-size: 14px;
    }

    .database-view-section {
      display: flex;
      align-items: center;
      height: 100%;
      margin-right: 4px;
      padding: 0 4px 0 8px;
      border-left: 1px solid var(--affine-divider-color);
      font-size: 12px;
      color: var(--affine-text-secondary-color);
      white-space: nowrap;
    }
  `;

  private addView(type: DataViewMode, personal: boolean) {
    try {
      this.viewManager.viewAdd(type, personal);
    } catch (error) {
      if (!personal) throw error;
      // E.g. a board needs a property to group by, and a personal view must not
      // add one to the database.
      console.error(error);
      this.dataViewLogic.root.config.notification.toast(
        'Add a Select, Multi-select, Checkbox or Member property first'
      );
      return;
    }
    this.dataViewLogic.root.config.eventTrace('AddDatabaseView', {
      type: type,
    });
  }

  private get personalAvailable() {
    return this.viewManager.personalViewsAvailable$.value;
  }

  private heading(text: string): MenuConfig {
    return () =>
      html`<div
        style="padding:4px;font-size:12px;line-height:20px;color:var(--affine-text-secondary-color);"
      >
        ${text}
      </div>`;
  }

  /** The entries that create a view, for everyone or only for this user. */
  private createItems(): MenuConfig[] {
    const create = (personal: boolean) =>
      this.dataSource.viewMetas.map(v =>
        menu.action({
          name: v.model.defaultName,
          testId: personal ? `create-my-view-${v.type}` : undefined,
          prefix: html`<uni-lit .uni=${v.renderer.icon}></uni-lit>`,
          select: () => {
            this.addView(v.type, personal);
          },
        })
      );
    const currentId = this.viewManager.currentViewId$.value;
    const groups: MenuConfig[] = [];
    if (!this.readonly) {
      groups.push(
        menu.group({
          items: [
            ...(this.personalAvailable
              ? [this.heading('New for everyone')]
              : []),
            ...create(false),
          ],
        })
      );
    }
    if (this.personalAvailable) {
      groups.push(
        menu.group({
          items: [
            this.heading('New only for me'),
            ...create(true),
            menu.action({
              name: 'Save current view as my view',
              hide: () =>
                !currentId || this.viewManager.viewIsPersonal(currentId),
              prefix: LockIcon(),
              select: () => {
                if (currentId) this.viewManager.viewSaveAsPersonal(currentId);
              },
            }),
          ],
        })
      );
    }
    return groups;
  }

  _addViewMenu = (event: MouseEvent) => {
    popFilterableSimpleMenu(
      popupTargetFromElement(event.currentTarget as HTMLElement),
      this.createItems()
    );
  };

  private viewItem(id: string): MenuConfig[] {
    const view = this.viewManager.viewGet(id);
    if (!view) {
      return [];
    }
    const openViewOption = (event: MouseEvent) => {
      event.stopPropagation();
      this.openViewOption(
        popupTargetFromElement(event.currentTarget as HTMLElement),
        id
      );
    };
    return [
      menu.action({
        prefix: html`<uni-lit .uni=${this.getRenderer(id)?.icon}></uni-lit>`,
        name: view.name$.value ?? '',
        label: () => html`${view.name$.value}`,
        isSelected: this.viewManager.currentViewId$.value === id,
        select: () => {
          this.viewManager.setCurrentView(id);
          this.onChangeView?.(id);
        },
        postfix: html`<div
          class="dv-hover dv-round-4"
          @click="${openViewOption}"
          style="display:flex;align-items:center;"
        >
          ${MoreHorizontalIcon()}
        </div>`,
      }),
    ];
  }

  /** The views of the same kind, everyone's or only mine. */
  private viewsLike(id: string) {
    const personal = this.viewManager.viewIsPersonal(id);
    return this.viewManager.views$.value.filter(
      other => this.viewManager.viewIsPersonal(other) === personal
    );
  }

  _showMore = (event: MouseEvent) => {
    const views = this.viewManager.views$.value;
    const isPersonal = (id: string) => this.viewManager.viewIsPersonal(id);
    const shared = views.filter(id => !isPersonal(id));
    const personal = views.filter(isPersonal);
    popFilterableSimpleMenu(
      popupTargetFromElement(event.currentTarget as HTMLElement),
      [
        menu.group({
          items: [
            ...(personal.length ? [this.heading('Everyone')] : []),
            ...shared.flatMap(id => this.viewItem(id)),
          ],
        }),
        ...(personal.length
          ? [
              menu.group({
                items: [
                  this.heading('Only me'),
                  ...personal.flatMap(id => this.viewItem(id)),
                ],
              }),
            ]
          : []),
        ...this.createItems(),
      ]
    );
  };

  openViewOption = (target: PopupTarget, id: string) => {
    const personal = this.viewManager.viewIsPersonal(id);
    const saveAsMine = menu.action({
      name: 'Save as my view',
      hide: () => personal || !this.personalAvailable,
      prefix: LockIcon(),
      select: () => {
        this.viewManager.viewSaveAsPersonal(id);
      },
    });
    if (this.readonly && !personal) {
      if (this.personalAvailable) {
        popMenu(target, { options: { items: [saveAsMine] } });
      }
      return;
    }
    const views = this.viewsLike(id);
    const index = views.findIndex(v => v === id);
    const viewId = views[index];
    if (!viewId) {
      return;
    }
    const view = this.viewManager.viewGet(viewId);
    if (!view) {
      return;
    }
    popMenu(target, {
      options: {
        items: [
          menu.input({
            initialValue: view.name$.value,
            placeholder: 'View name',
            onChange: text => {
              view.nameSet(text);
            },
          }),
          menu.group({
            items: [
              menu.action({
                name: 'Edit View',
                prefix: InfoIcon(),
                select: () => {
                  this.closest('affine-data-view-renderer')
                    ?.querySelector('data-view-header-tools-view-options')
                    ?.openMoreAction(target);
                },
              }),
              menu.action({
                name: 'Move Left',
                hide: () => index === 0,
                prefix: MoveLeftIcon(),
                select: () => {
                  const targetId = views[index - 1];
                  this.viewManager.moveTo(
                    id,
                    targetId ? { before: true, id: targetId } : 'start'
                  );
                },
              }),
              menu.action({
                name: 'Move Right',
                prefix: MoveRightIcon(),
                hide: () => index === views.length - 1,
                select: () => {
                  const targetId = views[index + 1];
                  this.viewManager.moveTo(
                    id,
                    targetId ? { before: false, id: targetId } : 'end'
                  );
                },
              }),
            ],
          }),
          menu.group({
            items: [
              menu.action({
                name: 'Duplicate',
                prefix: DuplicateIcon(),
                select: () => {
                  this.viewManager.viewDuplicate(id);
                },
              }),
              saveAsMine,
              menu.action({
                name: 'Share with everyone',
                hide: () => !personal || this.readonly,
                prefix: ShareIcon(),
                select: () => {
                  this.viewManager.viewPublish(id);
                },
              }),
              menu.action({
                name: 'Delete',
                prefix: DeleteIcon(),
                select: () => {
                  view.delete();
                },
                class: { 'delete-item': true },
              }),
            ],
          }),
        ],
      },
    });
  };

  renderMore = (count: number) => {
    const views = this.viewManager.views$.value;
    if (count === views.length) {
      if (this.readonly && !this.personalAvailable) {
        return;
      }
      return html`<div
        class="database-view-button dv-icon-16 dv-hover"
        data-testid="database-add-view-button"
        @click="${this._addViewMenu}"
      >
        ${PlusIcon()}
      </div>`;
    }
    return html`
      <div class="database-view-button dv-hover" @click="${this._showMore}">
        ${views.length - count} More
      </div>
    `;
  };

  renderViews = () => {
    const views = this.viewManager.views$.value;
    const firstPersonal = views.find(id => this.viewManager.viewIsPersonal(id));
    return views.map(id => () => {
      const personal = this.viewManager.viewIsPersonal(id);
      const classList = classMap({
        'database-view-button': true,
        'dv-hover': true,
        selected: this.viewManager.currentViewId$.value === id,
      });
      const view = this.viewManager.viewDataGet(id);
      return html`
        <div style="display:flex;height:100%;">
          ${
            id === firstPersonal
              ? html`<div class="database-view-section">Only me</div>`
              : nothing
          }
          <div
            class="${classList}"
            style="margin-right: 4px;"
            @click="${(event: MouseEvent) => this.clickView(event, id)}"
          >
            <uni-lit
              class="icon"
              .uni="${this.getRenderer(id)?.icon}"
            ></uni-lit>
            <div class="name">${view?.name}</div>
            ${
              personal
                ? html`<div
                    class="database-view-personal"
                    title="Only you can see this view"
                    aria-label="Only you can see this view"
                  >
                    ${LockIcon()}
                  </div>`
                : nothing
            }
          </div>
        </div>
      `;
    });
  };

  get readonly() {
    return this.viewManager.settingsReadonly$.value;
  }

  private getRenderer(viewId: string) {
    return this.dataSource.viewMetaGetById(viewId)?.renderer;
  }

  private clickView(event: MouseEvent, id: string) {
    if (this.viewManager.currentViewId$.value !== id) {
      this.viewManager.setCurrentView(id);
      this.onChangeView?.(id);
      return;
    }
    this.openViewOption(
      popupTargetFromElement(event.currentTarget as HTMLElement),
      id
    );
  }

  override render() {
    return html`
      <component-overflow
        .renderItem="${this.renderViews()}"
        .renderMore="${this.renderMore}"
      ></component-overflow>
    `;
  }

  @property({ attribute: false })
  accessor onChangeView: ((id: string) => void) | undefined;
}

declare global {
  interface HTMLElementTagNameMap {
    'data-view-header-views': DataViewHeaderViews;
  }
}
