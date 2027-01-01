import * as contextMenu from '@blocksuite/affine-components/context-menu';
import { signal } from '@preact/signals-core';
import { render } from 'lit';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GroupOldRows } from '../core/group-by/group-title.js';
import type { Group } from '../core/group-by/trait.js';
import {
  canAutoHide,
  parseAutoHideHours,
} from '../view-presets/kanban/auto-hide.js';
import { autoHideLabel } from '../view-presets/kanban/auto-hide-setting.js';
import { DataViewHeaderViews } from '../widget-presets/views-bar/views-view.js';

customElements.define('test-header-views', DataViewHeaderViews);

const setup = ({ readonly = false, available = true, personal = ['p'] }) => {
  const views = ['s1', 's2', ...personal];
  const viewManager = {
    views$: signal(views),
    currentViewId$: signal('s1'),
    settingsReadonly$: signal(readonly),
    personalViewsAvailable$: signal(available),
    viewIsPersonal: (id: string) => personal.includes(id),
    viewDataGet: (id: string) => ({ id, name: id }),
    viewGet: (id: string) => ({
      name$: signal(id),
      nameSet: vi.fn(),
      delete: vi.fn(),
    }),
    viewAdd: vi.fn(),
    viewSaveAsPersonal: vi.fn(),
    viewPublish: vi.fn(),
    viewDuplicate: vi.fn(),
    moveTo: vi.fn(),
    setCurrentView: vi.fn(),
    dataSource: {
      viewMetas: [
        { type: 'kanban', model: { defaultName: 'Kanban' }, renderer: {} },
      ],
      viewMetaGetById: () => undefined,
    },
  };
  const toast = vi.fn();
  const bar = new DataViewHeaderViews();
  bar.dataViewLogic = {
    view: { manager: viewManager },
    root: { config: { eventTrace: vi.fn(), notification: { toast } } },
  } as never;
  type Action = Parameters<typeof contextMenu.menu.action>[0];
  const actions: Action[] = [];
  vi.spyOn(contextMenu.menu, 'action').mockImplementation(config => {
    actions.push(config);
    return () => undefined;
  });
  const target = { currentTarget: document.body } as unknown as MouseEvent;
  const visible = (run: () => void) => {
    actions.length = 0;
    run();
    return actions.filter(action => !action.hide?.()).map(a => a.name);
  };
  return {
    bar,
    viewManager,
    toast,
    actions,
    createMenu: () => visible(() => bar._addViewMenu(target)),
    optionsOf: (id: string) =>
      visible(() =>
        bar.openViewOption(
          contextMenu.popupTargetFromElement(document.body),
          id
        )
      ),
  };
};

describe('views bar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('offers both kinds of views to editors', () => {
    const { createMenu, optionsOf } = setup({});
    expect(createMenu()).toEqual([
      'Kanban',
      'Kanban',
      'Save current view as my view',
    ]);
    expect(optionsOf('s1')).toEqual([
      // created first, shown before Delete
      'Save as my view',
      'Edit View',
      'Move Right',
      'Duplicate',
      'Delete',
    ]);
    // the only personal view cannot move among the shared ones
    expect(optionsOf('p')).toEqual([
      'Edit View',
      'Duplicate',
      'Share with everyone',
      'Delete',
    ]);
  });

  it('offers readers only what stays with them', () => {
    const { createMenu, optionsOf, actions, viewManager } = setup({
      readonly: true,
    });
    expect(createMenu()).toEqual(['Kanban', 'Save current view as my view']);
    actions[0]?.select(document.body);
    expect(viewManager.viewAdd).toHaveBeenCalledWith('kanban', true);
    expect(optionsOf('s1')).toEqual(['Save as my view']);
    expect(optionsOf('p')).toEqual(['Edit View', 'Duplicate', 'Delete']);
  });

  it('is as before when there are no personal views', () => {
    const options = { available: false, personal: [] };
    expect(setup(options).createMenu()).toEqual(['Kanban']);
    vi.restoreAllMocks();
    const reader = setup({ ...options, readonly: true });
    expect(reader.optionsOf('s1')).toEqual([]);
    expect(reader.bar.renderMore(2)).toBeUndefined();
  });

  it('explains why a personal board cannot be created', () => {
    const { createMenu, actions, viewManager, toast } = setup({
      readonly: true,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    viewManager.viewAdd.mockImplementation(() => {
      throw new Error('no groupable column found');
    });
    createMenu();
    actions[0]?.select(document.body);
    expect(toast).toHaveBeenCalledOnce();
  });

  it('labels the personal section once', () => {
    const { bar } = setup({ personal: ['p1', 'p2'] });
    const box = document.createElement('div');
    const text = bar.renderViews().map(item => {
      render(item(), box);
      return box.textContent?.replace(/\s+/g, ' ').trim();
    });
    expect(text).toEqual(['s1', 's2', 'Only me p1', 'p2']);
  });
});

describe('old cards of a column', () => {
  it('shows the number and a switch', () => {
    const shown = signal(false);
    const group = {
      key: 'done',
      oldRows: [{}, {}],
      manager: {
        areOldRowsShown: () => shown.value,
        setOldRowsShown: (_: string, value: boolean) => {
          shown.value = value;
        },
      },
    } as unknown as Group;
    const box = document.createElement('div');
    const text = () => {
      render(GroupOldRows(group), box);
      return box.textContent?.replace(/\s+/g, ' ').trim();
    };
    expect(text()).toBe('2 older hidden Show');
    box.querySelector('button')?.click();
    expect(text()).toBe('2 older shown Hide');
    box.querySelector('button')?.click();
    expect(text()).toBe('2 older hidden Show');

    render(GroupOldRows({ ...group, oldRows: [] } as never), box);
    expect(box.textContent?.trim()).toBe('');
  });

  it('reads the setting', () => {
    expect(
      ['24', ' 5 ', '0', '-1', '1.5', 'x', '', '9000'].map(parseAutoHideHours)
    ).toEqual([
      24,
      5,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect([1, 5, 24, 72, 720, 30].map(autoHideLabel)).toEqual([
      '1 hour',
      '5 hours',
      '24 hours',
      '3 days',
      '30 days',
      '30 hours',
    ]);
    expect(canAutoHide({ key: 'Ungroups', value: null })).toBe(false);
    expect(canAutoHide({ key: 'false', value: false })).toBe(false);
    expect(canAutoHide({ key: 'true', value: true })).toBe(true);
    expect(canAutoHide({ key: 'done', value: 'done' })).toBe(true);
  });
});
