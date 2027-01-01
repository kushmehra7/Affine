export { TeamServiceError } from './error';
export { useTeamData } from './hooks/use-team-data';
export { useTeamErrorText } from './hooks/use-team-error-text';
export { TeamService, type TeamServiceStatus } from './services/team-service';
export * from './types';

import type { Framework } from '@toeverything/infra';

import { WorkspaceServerService } from '../cloud/services/workspace-server';
import {
  WorkspaceLocalState,
  WorkspaceScope,
  WorkspaceService,
} from '../workspace';
import { TeamService } from './services/team-service';
import { TeamServiceStore } from './stores/team-service';

export function configureTeamServiceModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(TeamService, [TeamServiceStore])
    .store(TeamServiceStore, [
      WorkspaceService,
      WorkspaceServerService,
      WorkspaceLocalState,
    ]);
}
