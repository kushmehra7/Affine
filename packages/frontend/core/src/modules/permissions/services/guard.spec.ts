import { Framework, LiveData } from '@toeverything/infra';
import { Subject } from 'rxjs';
import { describe, expect, test, vi } from 'vitest';

import { GuardService } from './guard';

function setup({
  isAdmin = false,
  tasksOnly = false,
}: { isAdmin?: boolean; tasksOnly?: boolean | null } = {}) {
  const access$ = new Subject<void>();
  const isAdmin$ = new LiveData<boolean | null>(isAdmin);
  const tasksOnly$ = new LiveData<boolean | null>(tasksOnly);
  const revalidate = vi.fn();
  const store = {
    subscribeWorkspaceAccess: () => access$,
    getWorkspacePermissions: vi.fn(async () => ({
      Workspace_CreateDoc: true,
      Workspace_Users_Manage: false,
    })),
    getDocPermissions: vi.fn(async () => ({ Doc_Update: true })),
  };
  const framework = new Framework();
  framework.service(
    GuardService,
    () =>
      new GuardService(
        store as any,
        { workspace: { flavour: 'cloud', openOptions: {} } } as any,
        {
          permission: {
            isOwner$: new LiveData<boolean | null>(false),
            isAdmin$,
            revalidate,
            waitForRevalidation: vi.fn(),
          },
        } as any,
        { tasksOnly$ } as any
      )
  );
  const guard = framework.provider().get(GuardService);
  return { access$, guard, isAdmin$, store, tasksOnly$ };
}

describe('GuardService', () => {
  test('revalidateCan publishes workspace permissions to can$', async () => {
    const { guard } = setup();
    const values: (boolean | undefined)[] = [];
    guard.can$('Workspace_CreateDoc').subscribe(v => values.push(v));

    guard.revalidateCan('Workspace_CreateDoc');

    await vi.waitFor(() => expect(values.at(-1)).toBe(true));
  });

  test('an open doc loses Doc_Update when the role changes', async () => {
    const { access$, guard, store } = setup();
    const values: (boolean | undefined)[] = [];
    guard.can$('Doc_Update', 'doc').subscribe(v => values.push(v));
    guard.revalidateCan('Doc_Update', 'doc');
    await vi.waitFor(() => expect(values.at(-1)).toBe(true));

    store.getDocPermissions.mockResolvedValue({ Doc_Update: false });
    access$.next();

    await vi.waitFor(() => expect(values.at(-1)).toBe(false));
  });

  test('a demoted admin does not keep admin access', async () => {
    const { guard, isAdmin$, store } = setup({ isAdmin: true });
    store.getDocPermissions.mockResolvedValue({ Doc_Update: false });
    const values: (boolean | undefined)[] = [];
    guard.can$('Doc_Update', 'doc').subscribe(v => values.push(v));
    await vi.waitFor(() => expect(values.at(-1)).toBe(true));

    isAdmin$.next(false);

    await vi.waitFor(() => expect(values.at(-1)).toBe(false));
  });

  test.each([false, true])(
    'tasks only: cards but not the doc, also for admins (%s)',
    async isAdmin => {
      const { guard, tasksOnly$, store } = setup({ isAdmin, tasksOnly: true });
      const doc: (boolean | undefined)[] = [];
      const cards: boolean[] = [];
      guard.can$('Doc_Update', 'doc').subscribe(v => doc.push(v));
      guard.canEditCards$('doc').subscribe(v => cards.push(v));
      guard.revalidateCan('Doc_Update', 'doc');

      await vi.waitFor(() => expect(cards.at(-1)).toBe(true));
      expect(doc).not.toContain(true);
      expect(doc.at(-1)).toBe(false);
      expect(await guard.can('Doc_Update', 'doc')).toBe(false);
      expect(await guard.can('Workspace_CreateDoc')).toBe(false);
      expect(await guard.can('Workspace_Users_Manage')).toBe(isAdmin);

      tasksOnly$.next(false);
      await vi.waitFor(() => expect(doc.at(-1)).toBe(true));
      expect(cards.at(-1)).toBe(false);
      expect(store.getDocPermissions).toHaveBeenCalledTimes(isAdmin ? 0 : 2);
    }
  );

  test('tasks only does not open docs that AFFiNE keeps readonly', async () => {
    const { guard, store } = setup({ tasksOnly: true });
    store.getDocPermissions.mockResolvedValue({ Doc_Update: false });
    const cards: boolean[] = [];
    guard.canEditCards$('doc').subscribe(v => cards.push(v));
    guard.revalidateCan('Doc_Update', 'doc');
    await vi.waitFor(() => expect(store.getDocPermissions).toHaveBeenCalled());
    await Promise.resolve();
    expect(cards).not.toContain(true);
  });

  test.each([false, true])(
    'a doc is not editable before the limit is known (admin: %s)',
    async isAdmin => {
      const { guard, tasksOnly$ } = setup({ isAdmin, tasksOnly: null });
      const doc: (boolean | undefined)[] = [];
      guard.can$('Doc_Update', 'doc').subscribe(v => doc.push(v));
      const once = guard.can('Doc_Update', 'doc');
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(doc).not.toContain(true);

      tasksOnly$.next(false);
      await vi.waitFor(() => expect(doc.at(-1)).toBe(true));
      expect(await once).toBe(true);
    }
  );
});
