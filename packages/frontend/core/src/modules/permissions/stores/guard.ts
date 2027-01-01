import { UserFriendlyError } from '@affine/error';
import {
  type GetDocRolePermissionsQuery,
  getDocRolePermissionsQuery,
} from '@affine/graphql';
import { Store } from '@toeverything/infra';
import { EMPTY } from 'rxjs';

import type { WorkspaceServerService } from '../../cloud';
import type { WorkspaceService } from '../../workspace';

export type WorkspacePermissionActions = string;

export type DocPermissionActions = keyof Omit<
  GetDocRolePermissionsQuery['workspace']['doc']['permissions'],
  '__typename'
>;

export class GuardStore extends Store {
  constructor(
    private readonly workspaceService: WorkspaceService,
    private readonly workspaceServerService: WorkspaceServerService
  ) {
    super();
  }

  subscribeWorkspaceAccess() {
    const workspace = this.workspaceService.workspace;
    if (
      workspace.flavour === 'local' ||
      workspace.openOptions.isSharedMode ||
      !this.workspaceServerService.server
    ) {
      return EMPTY;
    }
    return this.workspaceServerService.server.realtime.subscribe(
      'workspace.access.changed',
      { workspaceId: workspace.id }
    );
  }

  async getWorkspacePermissions(): Promise<
    Record<WorkspacePermissionActions, boolean>
  > {
    if (!this.workspaceServerService.server) {
      throw new Error('No server');
    }
    const { access } =
      await this.workspaceServerService.server.realtime.request(
        'workspace.access.get',
        { workspaceId: this.workspaceService.workspace.id },
        { timeoutMs: 10000 }
      );
    return access.permissions as Record<WorkspacePermissionActions, boolean>;
  }

  async getDocPermissions(
    docId: string
  ): Promise<Record<DocPermissionActions, boolean> | false> {
    if (!this.workspaceServerService.server) {
      throw new Error('No server');
    }
    try {
      const data = await this.workspaceServerService.server.gql({
        query: getDocRolePermissionsQuery,
        variables: {
          workspaceId: this.workspaceService.workspace.id,
          docId,
        },
      });
      return data.workspace.doc.permissions;
    } catch (error) {
      if (UserFriendlyError.fromAny(error).is('DOC_ACTION_DENIED')) {
        return false;
      }
      throw error;
    }
  }
}
