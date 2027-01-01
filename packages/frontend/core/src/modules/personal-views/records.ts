import { createSignalFromObservable } from '@blocksuite/affine/shared/utils';
import type { FrameworkProvider } from '@toeverything/infra';
import { map, of, switchMap } from 'rxjs';

import { AuthService, WorkspaceServerService } from '../cloud';
import { WorkspaceDBService } from '../db';
import { WorkspaceService } from '../workspace';
import type { PersonalViewRecords } from './store';

/**
 * Keeps the records in the `settings` table of the workspace's userdata: a
 * separate document per user, `userdata$<userId>$settings`. In a cloud
 * workspace it syncs to the user's other devices and the server gives it to
 * nobody else. In a local workspace it stays on the device.
 */
export const createPersonalViewRecords = (
  framework: FrameworkProvider
): PersonalViewRecords => {
  const { workspace } = framework.get(WorkspaceService);
  const db = framework.get(WorkspaceDBService);
  const auth = framework
    .get(WorkspaceServerService)
    .server?.scope.get(AuthService);

  // Without an account, a cloud workspace has no place that belongs to the user.
  // Neither has a page opened from a public link.
  const available$ = workspace.openOptions.isSharedMode
    ? of(false)
    : workspace.flavour === 'local'
      ? of(true)
      : (auth?.session.account$.pipe(map(account => !!account)) ?? of(false));

  return {
    available$: createSignalFromObservable(available$, false).signal,
    ready$: createSignalFromObservable(
      db.userdataDB$.pipe(switchMap(({ settings }) => settings.isReady$)),
      false
    ).signal,
    records$: createSignalFromObservable<{ key: string; value: unknown }[]>(
      db.userdataDB$.pipe(switchMap(({ settings }) => settings.find$())),
      []
    ).signal,
    put: (key, value) => {
      db.userdataDB$.value.settings.create({ key, value });
    },
    remove: key => {
      db.userdataDB$.value.settings.delete(key);
    },
  };
};
