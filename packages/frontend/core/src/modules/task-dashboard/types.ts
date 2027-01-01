import type { TaskReport } from '../team-service';

export type {
  TaskReport,
  TaskReportInput,
  TaskReportSettings,
} from '../team-service';
export type TaskReportPerson = TaskReport['people'][number];
export type TaskReportDay = TaskReport['days'][number];
export type TaskReportClosedCard = TaskReport['closedCards'][number];
