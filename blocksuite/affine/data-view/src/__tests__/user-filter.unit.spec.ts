import { expect, test } from 'vitest';

import { filterMatcher } from '../core/filter/filter-fn/matcher.js';
import { t } from '../core/logical/index.js';

const people = t.array.instance(t.user.instance());

test('cards can be filtered by the people on them', () => {
  const names = filterMatcher
    .filterListBySelfType(people)
    .map(({ name }) => name);
  expect(names.slice(0, 2)).toEqual([
    'includesOneOfUsers',
    'includesNoneOfUsers',
  ]);
  // Lists of options keep their own filters.
  expect(
    filterMatcher
      .filterListBySelfType(t.array.instance(t.tag.instance([])))
      .map(({ name }) => name)
  ).not.toContain('includesOneOfUsers');

  const filter = (name: string, self: unknown, value: string[]) =>
    filterMatcher.getFilterByName(name)!.impl(self as never, value as never);
  expect(filter('includesOneOfUsers', ['a', 'b'], ['b', 'c'])).toBe(true);
  expect(filter('includesOneOfUsers', ['a'], ['c'])).toBe(false);
  expect(filter('includesOneOfUsers', undefined, ['c'])).toBe(false);
  // Nobody chosen yet: show everything.
  expect(filter('includesOneOfUsers', [], [])).toBe(true);
  expect(filter('includesNoneOfUsers', ['a'], ['a'])).toBe(false);
  expect(filter('includesNoneOfUsers', undefined, ['a'])).toBe(true);
});
