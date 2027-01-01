/**
 * @vitest-environment happy-dom
 */
import { expect, test } from 'vitest';

import { memberPropertyModelConfig } from './define';

test('moving a card to another person keeps a value to store', () => {
  expect(
    memberPropertyModelConfig.config.rawValue.fromJson?.({
      value: ['a'],
      data: {},
      dataSource: {} as never,
    })
  ).toEqual(['a']);
});
