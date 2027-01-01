import {
  backoffRetry,
  effect,
  exhaustMapWithTrailing,
  fromPromise,
  LiveData,
  Service,
} from '@toeverything/infra';
import {
  combineLatest,
  exhaustMap,
  groupBy,
  map,
  mergeMap,
  Observable,
  type Subscription,
} from 'rxjs';

import type { TeamService } from '../../team-service';
import type { WorkspaceService } from '../../workspace';
import type {
  DocPermissionActions,
  GuardStore,
  WorkspacePermissionActions,
} from '../stores/guard';
import type { WorkspacePermissionService } from './permission';

/** What people who are limited to tasks do not get, even if AFFiNE allows it. */
const NOT_FOR_TASKS_ONLY: ReadonlySet<string> = new Set([
  'Workspace_CreateDoc',
  'Workspace_Properties_Create',
  'Workspace_Properties_Update',
  'Workspace_Properties_Delete',
  'Doc_Update',
  'Doc_Duplicate',
  'Doc_Properties_Update',
  'Doc_Trash',
  'Doc_Restore',
  'Doc_Delete',
  'Doc_Publish',
  'Doc_Unpublish',
  'Doc_TransferOwner',
  'Doc_Users_Manage',
]);

export class GuardService extends Service {
  constructor(
    private readonly guardStore: GuardStore,
    private readonly workspaceService: WorkspaceService,
    private readonly workspacePermissionService: WorkspacePermissionService,
    private readonly team: TeamService
  ) {
    super();
    // a role change must reach docs that are already open
    this.accessSubscription = this.guardStore
      .subscribeWorkspaceAccess()
      .subscribe({
        next: () => {
          this.revalidateWorkspacePermission();
          Object.keys(this.docPermissions$.value).forEach(docId =>
            this.revalidateDocPermission(docId)
          );
        },
        error: () => {},
      });
  }

  private readonly accessSubscription: Subscription;

  private readonly workspacePermissions$ = new LiveData<
    Partial<Record<WorkspacePermissionActions, boolean>>
  >({});

  private readonly docPermissions$ = new LiveData<
    Record<string, Partial<Record<DocPermissionActions, boolean>> | false>
  >({});

  private readonly isAdmin$ = LiveData.computed(get => {
    const isOwner = get(this.workspacePermissionService.permission.isOwner$);
    const isAdmin = get(this.workspacePermissionService.permission.isAdmin$);
    if (isOwner === null && isAdmin === null) {
      return null;
    }
    return isOwner || isAdmin;
  });

  /**
   * People limited to tasks cannot update a doc here, `canEditCards$` tells
   * whether its cards are editable. This limits the screen only: AFFiNE's server
   * still accepts their other changes. Admins can be limited as well.
   */
  private restrict(
    action: string,
    allowed: boolean | undefined,
    tasksOnly: boolean | null
  ) {
    if (!allowed || !NOT_FOR_TASKS_ONLY.has(action)) return allowed;
    // not known yet: like a permission that is still loading
    return tasksOnly === null ? undefined : !tasksOnly;
  }

  /** Whether the current user may edit the cards of boards and nothing else. */
  canEditCards$(docId: string): LiveData<boolean> {
    return LiveData.computed(get => {
      if (get(this.team.tasksOnly$) !== true) return false;
      if (get(this.isAdmin$)) return true;
      const permissions = get(this.docPermissions$)[docId];
      return !!permissions && !!permissions.Doc_Update;
    });
  }

  /**
   * @example
   * ```ts
   * guardService.can$('Workspace_Properties_Update');
   * guardService.can$('Doc_Update', docId);
   * ```
   *
   * @returns LiveData<boolean | undefined> the value is undefined if the permission is loading
   */
  can$<T extends WorkspacePermissionActions | DocPermissionActions>(
    action: T,
    ...args: T extends DocPermissionActions ? [string] : []
  ): LiveData<boolean | undefined> {
    const docId = args[0];
    return LiveData.from(
      new Observable(subscriber => {
        let prev: boolean | undefined = undefined;
        let wasAdmin = false;

        const subscription = combineLatest([
          (docId
            ? this.docPermissions$.pipe(
                map(permissions => permissions[docId] ?? {})
              )
            : this.workspacePermissions$.asObservable()) as Observable<
            Record<string, boolean> | false
          >,
          this.isAdmin$,
          this.team.tasksOnly$,
        ]).subscribe(([permissions, isAdmin, tasksOnly]) => {
          if (isAdmin) {
            wasAdmin = true;
          } else if (wasAdmin) {
            // permissions are not loaded for admins, load them after a demotion
            wasAdmin = false;
            if (docId) {
              this.revalidateDocPermission(docId);
            } else {
              this.revalidateWorkspacePermission();
            }
          }
          const current = this.restrict(
            action,
            isAdmin || (permissions !== false && permissions[action]),
            tasksOnly
          );
          if (current !== prev) {
            prev = current;
            subscriber.next(current);
          }
        });

        return () => {
          subscription.unsubscribe();
        };
      }),
      undefined
    );
  }

  async can<T extends WorkspacePermissionActions | DocPermissionActions>(
    action: T,
    ...args: T extends DocPermissionActions ? [string] : []
  ): Promise<boolean> {
    const docId = args[0];

    if (this.isAdmin$.value === null) {
      await this.workspacePermissionService.permission.waitForRevalidation();
    }

    const tasksOnly = NOT_FOR_TASKS_ONLY.has(action)
      ? await this.team.tasksOnly$.waitForNonNull()
      : null;

    if (this.isAdmin$.value === true) {
      return this.restrict(action, true, tasksOnly) ?? false;
    }

    const permissions = await (docId
      ? this.loadDocPermission(docId)
      : this.loadWorkspacePermission());

    return (
      this.restrict(
        action,
        permissions === false
          ? false
          : permissions[action as keyof typeof permissions],
        tasksOnly
      ) ?? false
    );
  }

  revalidateCan<T extends WorkspacePermissionActions | DocPermissionActions>(
    _action: T,
    ...args: T extends DocPermissionActions ? [string] : []
  ) {
    // revalidate workspace permission if it's not initialized
    if (this.isAdmin$.value === null) {
      this.workspacePermissionService.permission.revalidate();
    }

    if (this.isAdmin$.value === true) {
      // if the user is admin, the permission is always true
      return;
    }

    const docId = args[0];
    // revalidate permission
    if (docId) {
      this.revalidateDocPermission(docId);
    } else {
      this.revalidateWorkspacePermission();
    }
  }

  private readonly revalidateWorkspacePermission = effect(
    exhaustMapWithTrailing(() =>
      fromPromise(() => this.loadWorkspacePermission()).pipe(
        backoffRetry({
          count: Infinity,
        })
      )
    )
  );

  private readonly revalidateDocPermission = effect(
    groupBy((docId: string) => docId),
    mergeMap(doc$ =>
      doc$.pipe(
        exhaustMap((docId: string) =>
          fromPromise(() => this.loadDocPermission(docId)).pipe(
            backoffRetry({
              count: Infinity,
            })
          )
        )
      )
    )
  );

  private readonly loadWorkspacePermission = async () => {
    if (this.workspaceService.workspace.flavour === 'local') {
      return {} as Record<WorkspacePermissionActions, boolean>;
    }
    if (this.workspaceService.workspace.openOptions.isSharedMode) {
      return {};
    }
    const permissions = await this.guardStore.getWorkspacePermissions();
    this.workspacePermissions$.next(permissions);
    return permissions;
  };

  private readonly loadDocPermission = async (docId: string) => {
    if (this.workspaceService.workspace.flavour === 'local') {
      return {} as Record<DocPermissionActions, boolean>;
    }
    if (this.workspaceService.workspace.openOptions.isSharedMode) {
      return {};
    }
    const permissions = await this.guardStore.getDocPermissions(docId);
    this.docPermissions$.next({
      ...this.docPermissions$.value,
      [docId]: permissions,
    });
    return permissions;
  };

  override dispose() {
    this.accessSubscription.unsubscribe();
    this.revalidateWorkspacePermission.unsubscribe();
    this.revalidateDocPermission.unsubscribe();
  }
}
