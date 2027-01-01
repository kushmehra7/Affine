import { LiveData, Service } from '@toeverything/infra';

import type { TeamService } from '../../team-service';

/**
 * Module actions the current person may use in this workspace, from the team
 * service. Only for showing or hiding things: the service checks every request.
 */
export class ModuleAccessService extends Service {
  private readonly canByKey = new Map<string, LiveData<boolean>>();
  private readonly knownByKey = new Map<string, LiveData<boolean>>();

  constructor(private readonly team: TeamService) {
    super();
  }

  /**
   * For menus and other entries. False until the service has answered, while
   * it is down, and for workspaces it is not used for.
   */
  can(key: string): LiveData<boolean> {
    return this.cached(this.canByKey, key, () =>
      LiveData.computed(
        get =>
          get(this.team.isReady$) && !!get(this.team.me$)?.access.includes(key)
      )
    );
  }

  /** For open pages: the last answer also counts while the service is down. */
  lastKnown(key: string): LiveData<boolean> {
    return this.cached(this.knownByKey, key, () =>
      this.team.me$.map(me => !!me?.access.includes(key))
    );
  }

  private cached(
    cache: Map<string, LiveData<boolean>>,
    key: string,
    create: () => LiveData<boolean>
  ) {
    let value$ = cache.get(key);
    if (!value$) {
      value$ = create();
      cache.set(key, value$);
    }
    return value$;
  }
}
