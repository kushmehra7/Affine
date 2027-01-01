export { TaskReportService } from './services/task-report';

import type { Framework } from '@toeverything/infra';

import { TeamService } from '../team-service';
import { WorkspaceScope } from '../workspace';
import { TaskReportService } from './services/task-report';

export function configureTaskDashboardModule(framework: Framework) {
  framework.scope(WorkspaceScope).service(TaskReportService, [TeamService]);
}
