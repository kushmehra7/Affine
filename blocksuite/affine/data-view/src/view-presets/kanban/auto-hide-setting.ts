import {
  menu,
  type MenuConfig,
} from '@blocksuite/affine-components/context-menu';
import {
  ArrowRightSmallIcon,
  DateTimeIcon,
  DoneIcon,
} from '@blocksuite/icons/lit';
import { html } from 'lit';

import {
  AUTO_HIDE_DEFAULT_HOURS,
  canAutoHide,
  parseAutoHideHours,
} from './auto-hide.js';
import type { KanbanSingleView } from './kanban-view-manager.js';

const TITLE = 'Hide old cards';
const PRESETS = [24, 3 * 24, 7 * 24, 30 * 24];

export const autoHideLabel = (hours: number) =>
  hours > 24 && hours % 24 === 0
    ? `${hours / 24} days`
    : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;

const heading = (text: string): MenuConfig => {
  return () =>
    html`<div
      style="padding:4px;font-size:12px;line-height:20px;color:var(--affine-text-secondary-color);"
    >
      ${text}
    </div>`;
};

const getItems = (view: KanbanSingleView): MenuConfig[] => {
  const propertyId = view.groupBy$.value?.columnId;
  const stored = view.data$.value?.autoHide;
  const columns = stored?.propertyId === propertyId ? stored?.columns : [];
  const hours = stored?.hours ?? AUTO_HIDE_DEFAULT_HOURS;
  const groups = (view.groupTrait.groupsDataListAll$.value ?? []).filter(
    canAutoHide
  );
  return [
    menu.group({
      items: [
        heading('Hide cards in these columns'),
        ...groups.map(group => {
          const isSelected = columns?.includes(group.key) ?? false;
          return menu.action({
            name: group.name$.value || group.property.name$.value,
            isSelected,
            closeOnSelect: false,
            select: () => {
              const rest = (columns ?? []).filter(key => key !== group.key);
              view.autoHideSet({
                columns: isSelected ? rest : [...rest, group.key],
              });
              return false;
            },
          });
        }),
      ],
    }),
    menu.group({
      items: [
        heading('When they have been there for more than'),
        ...PRESETS.map(preset =>
          menu.action({
            name: autoHideLabel(preset),
            isSelected: hours === preset,
            closeOnSelect: false,
            select: () => {
              view.autoHideSet({ hours: preset });
              return false;
            },
          })
        ),
        menu.input({
          placeholder: 'Custom number of hours',
          initialValue: PRESETS.includes(hours) ? '' : `${hours}`,
          disableAutoFocus: true,
          postfix: PRESETS.includes(hours) ? undefined : DoneIcon(),
          onChange: text => {
            const custom = parseAutoHideHours(text);
            if (custom && custom !== hours) view.autoHideSet({ hours: custom });
          },
        }),
      ],
    }),
    heading(
      'Hidden cards are not deleted. The column shows how many there are.'
    ),
  ];
};

/** The entry in the view options of a board. */
export const autoHideSettingItems = (
  view: KanbanSingleView,
  navigate?: (title: string, getItems: () => MenuConfig[]) => void
): MenuConfig[] => {
  if (!navigate) return [];
  const config = view.autoHider.config$.value;
  return [
    menu.action({
      name: TITLE,
      prefix: DateTimeIcon(),
      closeOnSelect: false,
      postfix: html`
        <div style="font-size: 14px;">
          ${config ? autoHideLabel(config.hours) : 'Off'}
        </div>
        ${ArrowRightSmallIcon()}
      `,
      select: () => {
        navigate(TITLE, () => getItems(view));
        return false;
      },
    }),
  ];
};
