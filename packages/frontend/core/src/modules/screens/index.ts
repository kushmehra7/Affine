export { ScreensService } from './service';
export { ScreenPicker } from './views/picker';
export { ScreenViewer } from './views/viewer';

import type { Framework } from '@toeverything/infra';

import { TeamService } from '../team-service';
import { WorkspaceScope, WorkspaceService } from '../workspace';
import { ScreensService } from './service';

export function configureScreensModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(ScreensService, [TeamService, WorkspaceService]);
}
