/**
 * @vitest-environment happy-dom
 */
import { signal } from '@preact/signals-core';
import { describe, expect, test, vi } from 'vitest';

import { type PickedScreen, screensPropertyModelConfig } from './define';
import { isUiCard } from './ui-card';

const { rawValue, jsonValue } = screensPropertyModelConfig.config;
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

const source = (
  rows: Record<string, unknown>,
  kind = 'UI',
  name = 'Category'
) =>
  ({
    rows$: signal(Object.keys(rows)),
    properties$: signal(['kind', 'scr']),
    propertyTypeGet: (id: string) => (id === 'kind' ? 'select' : 'screens'),
    propertyNameGet: () => name,
    propertyDataGet: () => ({
      options: [
        { id: 'o1', value: kind },
        { id: 'o2', value: 'Fixes' },
      ],
    }),
    cellValueGet: (row: string, id: string) =>
      id === 'kind' ? row : rows[row],
  }) as any;

describe('the Screens field', () => {
  test('counts as its areas, for filters and groups', () => {
    const value = [
      screen('a', 'Orders'),
      screen('b', 'Bank'),
      screen('c', 'Orders'),
    ];
    const config = { value, data: {}, dataSource: source({}) };
    expect(rawValue.toJson(config)).toEqual(['Orders', 'Bank']);
    expect(rawValue.toString(config)).toBe('a, b, c');
    expect(jsonValue.isEmpty({ value: [], dataSource: source({}) })).toBe(true);
    const type = jsonValue.type({
      data: {},
      dataSource: source({ r1: value, r2: undefined, r3: 'broken' }),
    }) as any;
    expect(type.element.data.map((option: any) => option.id)).toEqual([
      'Bank',
      'Orders',
    ]);
  });

  test('is never overwritten by an area', () => {
    const old = [screen('a', 'Orders')];
    const write = (newValue: any) => {
      const setValue = vi.fn();
      rawValue.setValue!({
        value: old,
        newValue,
        data: {},
        dataSource: source({}),
        setValue,
      });
      return setValue.mock.calls;
    };
    const dragged = rawValue.fromJson!({
      value: ['Bank'],
      data: {},
      dataSource: source({}),
    });
    expect(write(dragged)).toEqual([]);
    expect(write(['Bank'])).toEqual([]);
    const pasted = rawValue.fromString({
      value: 'x',
      data: {},
      dataSource: source({}),
    });
    expect(write(pasted.value)).toEqual([]);
    expect(write([screen('b', 'Bank')])).toHaveLength(1);
    expect(write(undefined)).toEqual([[[]]]);
  });
});

test.each([
  ['UI', 'Category', true],
  [' ui ', 'Tags', true],
  ['UI', 'Team', false],
  ['Build', 'Category', false],
])('option %j in %s is about the interface: %s', (kind, name, expected) => {
  expect(isUiCard(source({}, kind, name), 'o1')).toBe(expected);
  expect(isUiCard(source({}, kind, name), 'o2')).toBe(false);
});
