/**
 * @vitest-environment happy-dom
 */
import 'fake-indexeddb/auto';

import { getStoreManager } from '@affine/core/blocksuite/manager/store';
import { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { Text } from '@blocksuite/affine/store';
import { TestWorkspace } from '@blocksuite/affine/store/test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { propertiesPresets } from '..';
import type { PickedScreen } from './define';

vi.mock('emoji-mart', () => ({ Picker: vi.fn() }));

const before = DatabaseBlockDataSource.externalProperties.value;
beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = propertiesPresets;
});
afterEach(() => {
  DatabaseBlockDataSource.externalProperties.value = before;
});

const screen = (title: string, area: string): PickedScreen => ({
  id: title,
  product: 'mobile',
  key: title,
  title,
  area,
  image: 'a'.repeat(64),
  width: 360,
  height: 800,
  pins: [],
});

test('a board grouped by area keeps the screens when cards move', () => {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  const store = workspace.createDoc('board').getStore({
    extensions: getStoreManager().config.init().value.get('store'),
  });
  store.load();
  const page = store.addBlock('affine:page', { title: new Text('Board') });
  const note = store.addBlock('affine:note', {}, page);
  const database = store.addBlock('affine:database', {}, note);
  const source = new DatabaseBlockDataSource(
    store.getModelById(database) as DatabaseBlockModel
  );
  const field = source.propertyAdd('end', { type: 'screens' })!;
  const [a, b] = [source.rowAdd('end'), source.rowAdd('end')];
  const picked = [screen('Done', 'Orders'), screen('Hub', 'Calculators')];
  source.cellValueChange(a, field, picked);

  const view = source.viewManager.viewGet(
    source.viewManager.viewAdd('kanban')
  ) as any;
  const { groupTrait } = view;
  groupTrait.changeGroup(field);
  const groups = () =>
    Object.fromEntries(
      Object.values(groupTrait.groupDataMap$.value as Record<string, any>).map(
        group => [group.key, group.rows.map((row: any) => row.rowId)]
      )
    );
  expect(groups()).toMatchObject({
    Orders: [a],
    Calculators: [a],
    Ungroups: [b],
  });

  groupTrait.moveCardTo(a, 'Orders', 'Ungroups', 'end');
  groupTrait.moveCardTo(b, 'Ungroups', 'Orders', 'end');
  const added = view.addCard('end', 'Orders');
  expect(source.cellValueGet(a, field)).toEqual(picked);
  expect(source.cellValueGet(b, field) ?? []).toEqual([]);
  expect(source.cellValueGet(added, field) ?? []).toEqual([]);
});
