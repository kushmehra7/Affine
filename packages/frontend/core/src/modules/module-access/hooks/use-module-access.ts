import { useLiveData, useService } from '@toeverything/infra';

import { ModuleAccessService } from '../services/module-access';

/**
 * Whether to show an entry for a module action, e.g. `dashboard.viewTeam`.
 * False while the team service is missing or down.
 */
export const useModuleAccess = (key: string): boolean =>
  useLiveData(useService(ModuleAccessService).can(key));

/** The same for a page that is already open: it stays while the service is down. */
export const useLastKnownModuleAccess = (key: string): boolean =>
  useLiveData(useService(ModuleAccessService).lastKnown(key));
