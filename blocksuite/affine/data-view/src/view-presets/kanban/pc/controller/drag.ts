import {
  getScrollContainer,
  type InsertToPosition,
} from '@blocksuite/affine-shared/utils';
import { Point, Rect } from '@blocksuite/global/gfx';
import type { ReactiveController } from 'lit';

import { isOrderedBySort } from '../../../../core/sort/explain.js';
import { ignoreClickOfDrag, startDrag } from '../../../../core/utils/drag.js';
import { scrollNearEdges } from '../../../../core/utils/edge-scroll.js';
import { KanbanCard } from '../card.js';
import { KanbanGroup } from '../group.js';
import type { KanbanViewUILogic } from '../kanban-view-ui-logic.js';

/** This far beside the board still counts as its first or last column. */
const NEAR = 40;

export class KanbanDragController implements ReactiveController {
  dragStart = (ele: KanbanCard, evt: PointerEvent) => {
    const host = this.host;
    if (!host) {
      return;
    }
    const eleRect = ele.getBoundingClientRect();
    const offsetLeft = evt.x - eleRect.left;
    const offsetTop = evt.y - eleRect.top;
    const preview = createDragPreview(
      ele,
      evt.x - offsetLeft,
      evt.y - offsetTop
    );
    const currentGroup = ele.closest('affine-data-view-kanban-group');
    ignoreClickOfDrag();
    const drag = startDrag<
      | { type: 'out'; callback: () => void }
      | {
          type: 'self';
          key: string;
          position: InsertToPosition;
        }
      | undefined,
      PointerEvent
    >(evt, {
      onDrag: () => undefined,
      onMove: evt => {
        preview.display(evt.x - offsetLeft, evt.y - offsetTop);
        const result = this.showIndicator(evt, ele);
        if (result) {
          return {
            type: 'self',
            key: result.group.group.key,
            position: result.position,
          };
        }
        if (!this.isOnBoard(evt)) {
          const callback = this.logic.root.config.onDrag;
          if (callback) {
            this.dropPreview.remove();
            return {
              type: 'out',
              callback: callback(evt, ele.cardId),
            };
          }
        }
        return;
      },
      onClear: () => {
        preview.remove();
        this.dropPreview.remove();
        cancelScroll();
      },
      onDrop: result => {
        if (!result) {
          return;
        }
        if (result.type === 'out') {
          result.callback();
          return;
        }
        if (
          result.key === currentGroup?.group.key &&
          isOrderedBySort(this.logic)
        ) {
          return;
        }
        if (result && currentGroup) {
          currentGroup.group.manager.moveCardTo(
            ele.cardId,
            currentGroup.group.key,
            result.key,
            result.position
          );
        }
      },
    });
    const cancelScroll = scrollNearEdges(
      host,
      this.scrollContainer,
      () => drag.mousePosition.value
    );
  };

  get host() {
    return this.logic.ui$.value;
  }

  dropPreview = createDropPreview();

  /** Columns reach further to the sides than the board's own element. */
  private isOnBoard(evt: MouseEvent) {
    return [this.host, this.scrollContainer].some(
      element => element && Rect.fromDOM(element).isPointIn(Point.from(evt))
    );
  }

  /** The column under the pointer, or the nearest one between two columns. */
  private getGroup(evt: MouseEvent): KanbanGroup | undefined {
    const target = document
      .elementsFromPoint(evt.x, evt.y)
      .find(v => v instanceof KanbanGroup);
    if (target) return target;
    const container = this.scrollContainer;
    if (!container) return;
    const board = container.getBoundingClientRect();
    if (
      evt.y < board.top ||
      evt.y > board.bottom ||
      evt.x < board.left - NEAR ||
      evt.x > board.right + NEAR
    ) {
      return;
    }
    const distance = (group: KanbanGroup) => {
      const { left, right } = group.getBoundingClientRect();
      return Math.max(left - evt.x, evt.x - right, 0);
    };
    const groups = [
      ...container.querySelectorAll('affine-data-view-kanban-group'),
    ].sort((a, b) => distance(a) - distance(b));
    return groups[0];
  }

  getInsertPosition = (
    evt: MouseEvent,
    self?: KanbanCard
  ):
    | { group: KanbanGroup; card?: KanbanCard; position: InsertToPosition }
    | undefined => {
    const group = this.getGroup(evt);
    if (!group) return;
    const cards = [...group.querySelectorAll('affine-data-view-kanban-card')];
    const card = getCardByPoint(
      cards.filter(card => card !== self),
      evt.y
    );
    // Nothing moves when the card is let go where it already is.
    const own = self ? cards.indexOf(self) : -1;
    if (own >= 0 && cards[own + 1] === card) return;
    return {
      group,
      card,
      position: card ? { before: true, id: card.cardId } : 'end',
    };
  };

  showIndicator = (
    evt: MouseEvent,
    self: KanbanCard | undefined
  ): { group: KanbanGroup; position: InsertToPosition } | undefined => {
    const position = this.getInsertPosition(evt, self);
    if (position) {
      this.dropPreview.display(position.group, self, position.card);
    } else {
      this.dropPreview.remove();
    }
    return position;
  };

  get scrollContainer() {
    const scrollContainer = this.logic.scrollContainer$.value;
    return scrollContainer;
  }

  constructor(private readonly logic: KanbanViewUILogic) {}

  hostConnected() {
    if (this.logic.view.readonly$.value) {
      return;
    }
    if (this.host) {
      // Pictures and links would start the browser's own drag, which ends ours.
      this.host.disposables.addFromEvent(this.host, 'dragstart', event => {
        const { target } = event;
        if (
          target instanceof Element &&
          target.closest('affine-data-view-kanban-card')
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
      this.host.disposables.add(
        this.logic.handleEvent('dragStart', context => {
          const event = context.get('pointerState').raw;
          const target = event.target;
          if (target instanceof Element) {
            const cell = target.closest('affine-data-view-kanban-cell');
            if (cell?.isEditing$.value) {
              return;
            }
            cell?.selectCurrentCell(false);
            const card = target.closest('affine-data-view-kanban-card');
            if (card) {
              this.dragStart(card, event);
            }
          }
          return true;
        })
      );
    }
  }
}

const createDragPreview = (card: KanbanCard, x: number, y: number) => {
  const preOpacity = card.style.opacity;
  card.style.opacity = '0.5';
  const div = document.createElement('div');
  const kanbanCard = new KanbanCard();
  kanbanCard.cardId = card.cardId;
  kanbanCard.kanbanViewLogic = card.kanbanViewLogic;
  kanbanCard.isFocus$.value = true;
  kanbanCard.style.backgroundColor = 'var(--affine-background-primary-color)';
  div.append(kanbanCard);
  div.className = 'with-data-view-css-variable';
  div.style.width = `${card.getBoundingClientRect().width}px`;
  div.style.position = 'fixed';
  div.style.pointerEvents = 'none';
  div.style.transform = 'rotate(-3deg)';
  div.style.left = `${x}px`;
  div.style.top = `${y}px`;
  div.style.zIndex = '9999';
  document.body.append(div);
  return {
    display(x: number, y: number) {
      div.style.left = `${Math.round(x)}px`;
      div.style.top = `${Math.round(y)}px`;
    },
    remove() {
      card.style.opacity = preOpacity;
      div.remove();
    },
  };
};
const createDropPreview = () => {
  const div = document.createElement('div');
  div.dataset.isDropPreview = 'true';
  div.style.pointerEvents = 'none';
  div.style.position = 'fixed';
  div.style.zIndex = '9999';
  div.style.height = '3px';
  div.style.borderRadius = '2px';
  div.style.backgroundColor = 'var(--affine-primary-color)';
  div.style.boxShadow = '0px 0px 8px 0px rgba(30, 150, 235, 0.35)';
  return {
    display(
      group: KanbanGroup,
      self: KanbanCard | undefined,
      card?: KanbanCard
    ) {
      const rect = (
        card ??
        group.querySelector('.group-body') ??
        group
      ).getBoundingClientRect();
      const last = [
        ...group.querySelectorAll('affine-data-view-kanban-card'),
      ].findLast(other => other !== self);
      const y = card
        ? rect.top
        : last
          ? last.getBoundingClientRect().bottom + 6
          : rect.top + 4;
      // The end of a short column may be scrolled away: show the line anyway.
      const top = getScrollContainer(group).getBoundingClientRect().top + 8;

      document.body.append(div);
      div.style.left = `${Math.round(rect.left)}px`;
      div.style.top = `${Math.round(Math.max(y - 2, top))}px`;
      div.style.width = `${Math.round(rect.width)}px`;
    },
    remove() {
      div.remove();
    },
  };
};

const getCardByPoint = (
  cards: KanbanCard[],
  y: number
): KanbanCard | undefined =>
  cards.find(card => {
    const rect = card.getBoundingClientRect();
    return (rect.top + rect.bottom) / 2 > y;
  });
