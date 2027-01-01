export {
  useLastKnownModuleAccess,
  useModuleAccess,
} from './hooks/use-module-access';
export { ModuleAccessService } from './services/module-access';

import { type Framework } from '@toeverything/infra';

import { TeamService } from '../team-service';
import { WorkspaceScope } from '../workspace';
import { ModuleAccessService } from './services/module-access';

export function configureModuleAccessModule(framework: Framework) {
  framework.scope(WorkspaceScope).service(ModuleAccessService, [TeamService]);
}
