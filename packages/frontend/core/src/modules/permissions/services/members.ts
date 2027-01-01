import {
  type Permission,
  type WorkspaceInviteLinkExpireTime,
  WorkspaceMemberStatus,
} from '@affine/graphql';
import { Service } from '@toeverything/infra';

import type { WorkspaceService } from '../../workspace';
import { WorkspaceMembers } from '../entities/members';
import type { WorkspaceMembersStore } from '../stores/members';

/** The most that the server returns at once. */
const MAX_TAKE = 100;

export class WorkspaceMembersService extends Service {
  constructor(
    private readonly store: WorkspaceMembersStore,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  members = this.framework.createEntity(WorkspaceMembers);

  /** Everybody who has joined, also those who are not on the current page. */
  async fetchAllMemberIds(signal?: AbortSignal): Promise<Set<string>> {
    const ids = new Set<string>();
    for (let skip = 0; ; skip += MAX_TAKE) {
      const { members } = await this.store.fetchMembers(
        this.workspaceService.workspace.id,
        skip,
        MAX_TAKE,
        signal
      );
      for (const { id, status } of members) {
        if (status === WorkspaceMemberStatus.Accepted) ids.add(id);
      }
      if (members.length < MAX_TAKE) return ids;
    }
  }

  async inviteMembers(emails: string[]) {
    return await this.store.inviteBatch(
      this.workspaceService.workspace.id,
      emails
    );
  }

  async generateInviteLink(expireTime: WorkspaceInviteLinkExpireTime) {
    return await this.store.generateInviteLink(
      this.workspaceService.workspace.id,
      expireTime
    );
  }

  async revokeInviteLink() {
    return await this.store.revokeInviteLink(
      this.workspaceService.workspace.id
    );
  }

  async revokeMember(userId: string) {
    return await this.store.revokeMemberPermission(
      this.workspaceService.workspace.id,
      userId
    );
  }

  async approveMember(userId: string) {
    return await this.store.approveMember(
      this.workspaceService.workspace.id,
      userId
    );
  }

  async adjustMemberPermission(userId: string, permission: Permission) {
    return await this.store.adjustMemberPermission(
      this.workspaceService.workspace.id,
      userId,
      permission
    );
  }
}
