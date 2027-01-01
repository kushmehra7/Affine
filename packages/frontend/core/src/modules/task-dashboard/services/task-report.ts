import { Service } from '@toeverything/infra';

import type { TeamService } from '../../team-service';
import type { TaskReportInput, TaskReportSettings } from '../types';

export class TaskReportService extends Service {
  constructor(private readonly team: TeamService) {
    super();
  }

  /** Changes when the settings were changed here or on the Slack page. */
  readonly settingsRevision$ = this.team.sharedSettingsRevision$;

  getReport(input: TaskReportInput, signal?: AbortSignal) {
    return this.team.api.getTaskReport(input, signal);
  }

  getSettings(signal?: AbortSignal) {
    return this.team.api.getReportSettings(signal);
  }

  async updateSettings(settings: TaskReportSettings) {
    const saved = await this.team.api.updateReportSettings(settings);
    this.team.sharedSettingsChanged();
    return saved;
  }
}
