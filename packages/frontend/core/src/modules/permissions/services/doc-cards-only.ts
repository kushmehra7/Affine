import { OnEvent, Service } from '@toeverything/infra';

import type { Doc } from '../../doc';
import { DocInitialized } from '../../doc/events';
import type { TeamService } from '../../team-service';

/** Limits every open doc to its board cards for people limited to tasks. */
@OnEvent(DocInitialized, t => t.onDocInitialized)
export class DocCardsOnlyService extends Service {
  constructor(private readonly team: TeamService) {
    super();
  }

  onDocInitialized(doc: Doc) {
    const subscription = this.team.tasksOnly$.subscribe(tasksOnly => {
      doc.blockSuiteDoc.cardsOnly = tasksOnly === true;
    });
    this.disposables.push(() => subscription.unsubscribe());
  }
}
