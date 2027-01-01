import type { WorkspaceRole } from '../affine/api.js';
import { WORKSPACE_ROLES } from '../affine/api.js';
import { type Database, ensureWorkspace, type Queryable } from '../db/index.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';
import type { AccessRegistry } from './registry.js';

export interface Subject {
  userId: string;
  role: WorkspaceRole;
}

export interface Policy {
  allowedRoles: string[];
  allowedUserIds: string[];
  deniedUserIds: string[];
}

/**
 * Denied wins over everything. Then named people, service admins and roles.
 * Everything that is not clearly allowed is refused.
 */
export function decide(
  policy: Policy | undefined,
  subject: Subject,
  isServiceAdmin: boolean
): boolean {
  if (!policy || !subject.userId) return false;
  if (policy.deniedUserIds.includes(subject.userId)) return false;
  if (!WORKSPACE_ROLES.includes(subject.role)) return false;
  return (
    policy.allowedUserIds.includes(subject.userId) ||
    isServiceAdmin ||
    policy.allowedRoles.includes(subject.role)
  );
}

export type PeopleList = 'service_admins' | 'tasks_only_people';

export const audit = (
  db: Queryable,
  workspaceId: string,
  actorId: string,
  action: string,
  detail: object = {}
) =>
  db.query(
    'INSERT INTO audit_log (workspace_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)',
    [workspaceId, actorId, action, JSON.stringify(detail)]
  );

export class AccessService {
  constructor(
    private readonly db: Database,
    readonly registry: AccessRegistry
  ) {}

  private async policies(workspaceId: string) {
    const { rows } = await this.db.query(
      'SELECT * FROM access_policies WHERE workspace_id = $1',
      [workspaceId]
    );
    return new Map(
      rows.map(row => [
        row.action as string,
        {
          allowedRoles: row.allowed_roles,
          allowedUserIds: row.allowed_user_ids,
          deniedUserIds: row.denied_user_ids,
        } as Policy,
      ])
    );
  }

  private policyOf(
    key: string,
    stored: Map<string, Policy>
  ): Policy | undefined {
    const action = this.registry.action(key);
    if (!action) return undefined;
    return (
      stored.get(key) ?? {
        allowedRoles: action.defaultRoles,
        allowedUserIds: [],
        deniedUserIds: [],
      }
    );
  }

  async people(workspaceId: string, list: PeopleList): Promise<string[]> {
    const { rows } = await this.db.query(
      `SELECT user_id FROM ${list} WHERE workspace_id = $1 ORDER BY added_at, user_id`,
      [workspaceId]
    );
    return rows.map(row => row.user_id);
  }

  /** The owner, and the people the owner named. Guests never count. */
  async isServiceAdmin(workspaceId: string, { userId, role }: Subject) {
    if (role === 'Owner') return true;
    if (role === 'External') return false;
    return (await this.people(workspaceId, 'service_admins')).includes(userId);
  }

  async summary(workspaceId: string, subject: Subject) {
    const [stored, isServiceAdmin, tasksOnly] = await Promise.all([
      this.policies(workspaceId),
      this.isServiceAdmin(workspaceId, subject),
      this.people(workspaceId, 'tasks_only_people'),
    ]);
    const access = this.registry
      .modules()
      .flatMap(({ actions }) => actions.map(({ key }) => key))
      .filter(key =>
        decide(this.policyOf(key, stored), subject, isServiceAdmin)
      );
    return {
      isServiceAdmin,
      tasksOnly: tasksOnly.includes(subject.userId),
      access,
    };
  }

  async can(workspaceId: string, subject: Subject, key: string) {
    const [stored, isServiceAdmin] = await Promise.all([
      this.policies(workspaceId),
      this.isServiceAdmin(workspaceId, subject),
    ]);
    return decide(this.policyOf(key, stored), subject, isServiceAdmin);
  }

  async require(workspaceId: string, subject: Subject, key: string) {
    if (!(await this.can(workspaceId, subject, key))) {
      const label = this.registry.action(key)?.label ?? key;
      throw new ApiError(403, 'FORBIDDEN', `You may not do this: ${label}.`);
    }
  }

  async requireServiceAdmin(workspaceId: string, subject: Subject) {
    if (!(await this.isServiceAdmin(workspaceId, subject))) {
      throw forbidden(
        'Only the workspace owner and service admins may do this.'
      );
    }
  }

  async list(workspaceId: string) {
    const stored = await this.policies(workspaceId);
    return this.registry.modules().map(({ module, label, actions }) => ({
      module,
      label,
      actions: actions.map(({ key, label, description }) => ({
        key,
        label,
        description: description ?? null,
        ...this.policyOf(key, stored)!,
        isDefault: !stored.has(key),
      })),
    }));
  }

  private async one(workspaceId: string, key: string) {
    const modules = await this.list(workspaceId);
    return modules
      .flatMap(({ actions }) => actions)
      .find(action => action.key === key)!;
  }

  async setPolicy(
    workspaceId: string,
    actorId: string,
    key: string,
    policy: Policy
  ) {
    if (!this.registry.action(key)) throw notFound('There is no such action.');
    if (
      policy.allowedRoles.some(
        role => !WORKSPACE_ROLES.includes(role as WorkspaceRole)
      )
    ) {
      throw badRequest(`Roles must be some of: ${WORKSPACE_ROLES.join(', ')}.`);
    }
    if (policy.allowedUserIds.some(id => policy.deniedUserIds.includes(id))) {
      throw badRequest('A person cannot be both allowed and denied.');
    }
    const lists = [
      policy.allowedRoles,
      policy.allowedUserIds,
      policy.deniedUserIds,
    ].map(list => [...new Set(list)]);
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query(
        `INSERT INTO access_policies
           (workspace_id, action, allowed_roles, allowed_user_ids, denied_user_ids, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, action) DO UPDATE SET
           allowed_roles = excluded.allowed_roles, allowed_user_ids = excluded.allowed_user_ids,
           denied_user_ids = excluded.denied_user_ids, updated_by = excluded.updated_by,
           updated_at = now()`,
        [workspaceId, key, ...lists, actorId]
      );
      await audit(tx, workspaceId, actorId, 'access.set', { key, ...policy });
    });
    return this.one(workspaceId, key);
  }

  async resetPolicy(workspaceId: string, actorId: string, key: string) {
    if (!this.registry.action(key)) throw notFound('There is no such action.');
    await this.db.transaction(async tx => {
      await tx.query(
        'DELETE FROM access_policies WHERE workspace_id = $1 AND action = $2',
        [workspaceId, key]
      );
      await audit(tx, workspaceId, actorId, 'access.reset', { key });
    });
    return this.one(workspaceId, key);
  }

  async setPeople(
    workspaceId: string,
    actorId: string,
    list: PeopleList,
    userIds: string[]
  ) {
    const ids = [...new Set(userIds)];
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query(
        `DELETE FROM ${list} WHERE workspace_id = $1 AND user_id <> ALL($2)`,
        [workspaceId, ids]
      );
      await tx.query(
        `INSERT INTO ${list} (workspace_id, user_id, added_by)
         SELECT $1, id, $3 FROM unnest($2::text[]) AS id ON CONFLICT DO NOTHING`,
        [workspaceId, ids, actorId]
      );
      await audit(tx, workspaceId, actorId, `${list}.set`, { userIds: ids });
    });
    return ids;
  }
}
