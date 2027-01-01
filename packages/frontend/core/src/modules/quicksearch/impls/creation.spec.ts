/**
 * @vitest-environment happy-dom
 */
import { Framework, LiveData } from '@toeverything/infra';
import { describe, expect, test, vi } from 'vitest';

import { CreationQuickSearchSession } from './creation';
import { JournalsQuickSearchSession } from './journals';

function setup(
  canCreate: boolean | undefined,
  journals: { id: string }[] = []
) {
  const guard = {
    can$: () => new LiveData(canCreate),
    revalidateCan: vi.fn(),
  } as any;
  const ensureJournalByDate = vi.fn(() => journals[0] ?? { id: 'new' });
  const framework = new Framework();
  framework.entity(
    CreationQuickSearchSession,
    () => new CreationQuickSearchSession(guard)
  );
  framework.entity(
    JournalsQuickSearchSession,
    () =>
      new JournalsQuickSearchSession(
        { ensureJournalByDate, journalsByDate: () => journals } as any,
        {} as any,
        { getJournalIcon: () => () => null } as any,
        guard
      )
  );
  const provider = framework.provider();
  return {
    creation: provider.createEntity(CreationQuickSearchSession),
    journals: provider.createEntity(JournalsQuickSearchSession),
    ensureJournalByDate,
  };
}

describe('quick search without the permission to create docs', () => {
  test.each([
    [true, 2],
    // still loading, and local workspaces
    [undefined, 2],
    [false, 0],
  ])('permission %s offers %i new docs', (canCreate, count) => {
    const { creation } = setup(canCreate);
    creation.query('plan');
    expect(creation.items$.value).toHaveLength(count);
  });

  test('a journal is offered only when it exists', async () => {
    const missing = setup(false);
    missing.journals.query('today');
    expect(missing.journals.items$.value.map(item => item.id)).toEqual([
      'journal:pick-a-date',
    ]);

    const existing = setup(false, [{ id: 'j1' }]);
    existing.journals.query('today');
    const [item] = existing.journals.items$.value;
    await expect(item.payload?.getDocId()).resolves.toBe('j1');

    const allowed = setup(true);
    allowed.journals.query('today');
    expect(allowed.journals.items$.value).toHaveLength(2);
  });
});
