import { LiveData, Service } from '@toeverything/infra';
import type { Subscription } from 'rxjs';

import { TeamServiceError } from '../error';
import type { TeamServiceStore } from '../stores/team-service';
import type { TeamMe } from '../types';

/**
 * - `off`: not used for this workspace, nothing is ever requested.
 * - `absent`: this domain has no team service, or not for this workspace.
 * - `unavailable`: it did not answer, or refused to.
 */
export type TeamServiceStatus =
  | 'off'
  | 'loading'
  | 'ready'
  | 'absent'
  | 'unavailable';

const MINUTE = 60_000;
const CHECK_EVERY = MINUTE;
const CHECK_ABSENT_EVERY = 10 * MINUTE;
/** The longest time a page stays readonly because nothing is known yet. */
const HOLD_FOR = 5_000;

const isHidden = () =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * What our own service (`team-service/`) says about the current person.
 *
 * It asks once when the workspace opens, then once a minute while the page is
 * visible. After failures it waits longer each time, ten minutes at most.
 */
export class TeamService extends Service {
  readonly status$ = new LiveData<TeamServiceStatus>('off');
  /**
   * The last answer. It stays while the service is down, so that open pages do
   * not lose what somebody typed. The service checks every request itself.
   */
  readonly me$ = new LiveData<TeamMe | null>(null);
  readonly isReady$ = this.status$.map(status => status === 'ready');
  /**
   * Whether this person gets readonly pages with editable cards. `null` means
   * "not known yet, stay readonly", for `HOLD_FOR` at most:
   *
   * 1. The service's answer counts.
   * 2. Before it arrives, or when the service is down, the last answer on this
   *    device counts, for a week if it limits the person.
   * 3. Without one, pages stay readonly until the first answer or failure and
   *    are normal after a failure.
   *
   * So a broken service never locks people out who were not limited before. It
   * is a limit on screen only: AFFiNE's server does not know about it.
   */
  readonly tasksOnly$ = new LiveData<boolean | null>(false);
  /**
   * Goes up when something changes that dashboards depend on: the time zone, the
   * done statuses, or who is meant by the names on boards.
   */
  readonly sharedSettingsRevision$ = new LiveData(0);

  private readonly subscriptions: Subscription[] = [];
  private accountId: string | null = null;
  private request?: AbortController;
  private failures = 0;
  private nextCheckAt = 0;
  private checkTimer?: ReturnType<typeof setTimeout>;
  private holdTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly api: TeamServiceStore) {
    super();
    this.subscriptions.push(
      this.api.watchAccountId().subscribe(accountId => this.start(accountId)),
      this.api.watchAccessChanged().subscribe({
        next: () => this.refresh(),
        error: () => {},
      })
    );
    globalThis.document?.addEventListener(
      'visibilitychange',
      this.onVisibilityChange
    );
  }

  refresh = () => {
    const { accountId } = this;
    this.request?.abort();
    clearTimeout(this.checkTimer);
    if (!accountId) return;
    const request = new AbortController();
    this.request = request;
    this.api
      .getMe(request.signal)
      .then(
        me => {
          if (this.request !== request) return;
          this.failures = 0;
          this.me$.setValue(me);
          this.api.remember(accountId, me.tasksOnly);
          this.settle('ready', me.tasksOnly, CHECK_EVERY);
        },
        error => {
          if (this.request !== request) return;
          if (this.isAbsent(error)) {
            this.failures = 0;
            this.me$.setValue(null);
            this.api.remember(accountId, false);
            this.settle('absent', false, CHECK_ABSENT_EVERY);
            return;
          }
          // Signed out, or no member any more. Not a reason to change limits.
          if (
            error instanceof TeamServiceError &&
            error.problem === 'refused'
          ) {
            const { status } = error;
            if (status === 401 || status === 403) this.me$.setValue(null);
          }
          this.failures++;
          this.settle(
            'unavailable',
            this.tasksOnly$.value ?? false,
            Math.min(CHECK_EVERY * 2 ** (this.failures - 1), CHECK_ABSENT_EVERY)
          );
        }
      )
      .catch(error => console.error(error));
  };

  /** Call after such a change. */
  sharedSettingsChanged() {
    this.sharedSettingsRevision$.setValue(
      this.sharedSettingsRevision$.value + 1
    );
  }

  private isAbsent(error: unknown) {
    return (
      error instanceof TeamServiceError &&
      (error.problem === 'absent' || error.code === 'NOT_FOUND')
    );
  }

  private start(accountId: string | null) {
    this.stop();
    this.accountId = accountId;
    this.failures = 0;
    this.me$.setValue(null);
    if (!accountId) {
      this.tasksOnly$.setValue(false);
      this.status$.setValue('off');
      return;
    }
    const remembered = this.api.getRemembered(accountId);
    this.tasksOnly$.setValue(remembered);
    this.status$.setValue('loading');
    if (remembered === null) {
      this.holdTimer = setTimeout(() => {
        if (this.tasksOnly$.value === null) this.tasksOnly$.setValue(false);
      }, HOLD_FOR);
    }
    this.refresh();
  }

  private settle(
    status: TeamServiceStatus,
    tasksOnly: boolean,
    nextCheck: number
  ) {
    clearTimeout(this.holdTimer);
    this.tasksOnly$.setValue(tasksOnly);
    this.status$.setValue(status);
    this.nextCheckAt = Date.now() + nextCheck;
    this.checkTimer = setTimeout(() => {
      // Hidden pages ask again when somebody looks at them.
      if (!isHidden()) this.refresh();
    }, nextCheck);
  }

  private readonly onVisibilityChange = () => {
    if (
      !isHidden() &&
      this.status$.value !== 'off' &&
      this.status$.value !== 'loading' &&
      Date.now() >= this.nextCheckAt
    ) {
      this.refresh();
    }
  };

  private stop() {
    this.request?.abort();
    this.request = undefined;
    clearTimeout(this.checkTimer);
    clearTimeout(this.holdTimer);
  }

  override dispose(): void {
    this.stop();
    this.subscriptions.forEach(subscription => subscription.unsubscribe());
    globalThis.document?.removeEventListener(
      'visibilitychange',
      this.onVisibilityChange
    );
  }
}
