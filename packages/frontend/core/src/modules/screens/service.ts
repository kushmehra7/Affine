import { LiveData, Service } from '@toeverything/infra';

import { type ScreenList, type TeamService } from '../team-service';
import type { WorkspaceService } from '../workspace';

/** The pictures change once a night. */
const FRESH_FOR = 5 * 60_000;

/** Pictures of the product's screens, kept by `team-service/`. */
export class ScreensService extends Service {
  /** The last list. It stays when it cannot be loaded again. */
  readonly list$ = new LiveData<ScreenList | null>(null);
  private loadedAt = 0;
  private loading?: Promise<ScreenList>;

  constructor(
    private readonly team: TeamService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  load(force = false): Promise<ScreenList> {
    const { value } = this.list$;
    if (!force && value && Date.now() - this.loadedAt < FRESH_FOR)
      return Promise.resolve(value);
    this.loading ??= this.team.api
      .getScreens()
      .then(list => {
        this.loadedAt = Date.now();
        this.list$.setValue(list);
        return list;
      })
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }

  imageUrl(hash: string) {
    const { id } = this.workspaceService.workspace;
    return `/team-api/v1/workspaces/${encodeURIComponent(id)}/screens/images/${encodeURIComponent(hash)}`;
  }

  /** Before pictures are put on a card: others are deleted after a while. */
  keep(hashes: string[]) {
    return this.team.api.keepScreens(hashes);
  }

  /** `null` goes back to the name the nightly job gave it. */
  async rename(product: string, key: string, title: string | null) {
    await this.team.api.renameScreen({ product, key, title });
    await this.load(true);
  }
}
