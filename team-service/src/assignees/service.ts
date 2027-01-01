import { audit } from '../access/service.js';
import type { Member } from '../affine/api.js';
import { type Database, ensureWorkspace } from '../db/index.js';
import { nameKey, NameResolver } from './names.js';

export interface AssigneeName {
  name: string;
  userId: string | null;
  userName: string | null;
  source: 'auto' | 'manual' | 'none';
  candidates: { userId: string; name: string }[];
}

/** Which member a name on a board means. Creates no accounts and no roles. */
export class AssigneeNames {
  constructor(
    private readonly db: Database,
    /** The bot is a member as well, but nobody assigns work to it. */
    private readonly botEmail: string
  ) {}

  private async choices(workspaceId: string) {
    const { rows } = await this.db.query(
      'SELECT name, user_id FROM assignee_names WHERE workspace_id = $1 ORDER BY name',
      [workspaceId]
    );
    return rows.map(row => [row.name, row.user_id] as [string, string | null]);
  }

  private people(members: Member[]) {
    const bot = this.botEmail.toLowerCase();
    return members.filter(({ email }) => email?.toLowerCase() !== bot);
  }

  async resolver(workspaceId: string, members: Member[]) {
    return new NameResolver(
      this.people(members),
      await this.choices(workspaceId)
    );
  }

  /** The names on the given docs, and the ones somebody has decided about. */
  async list(
    workspaceId: string,
    members: Member[],
    docIds: string[]
  ): Promise<AssigneeName[]> {
    const [choices, { rows }] = await Promise.all([
      this.choices(workspaceId),
      this.db.query(
        `SELECT DISTINCT unnest(assignee_names) AS name FROM boards
         WHERE workspace_id = $1 AND doc_id = ANY($2) ORDER BY name`,
        [workspaceId, docIds]
      ),
    ]);
    const resolver = new NameResolver(this.people(members), choices);
    const names = new Map<string, string>();
    for (const name of [
      ...rows.map(row => row.name as string),
      ...choices.map(([name]) => name),
    ]) {
      if (!names.has(nameKey(name))) names.set(nameKey(name), name);
    }
    return [...names.values()].map(name => {
      const { userId, source, candidates } = resolver.match(name);
      return {
        name,
        userId,
        userName:
          userId === null ? null : (resolver.label(userId) ?? 'Former member'),
        source,
        candidates: candidates.map(id => ({
          userId: id,
          name: resolver.label(id) ?? '',
        })),
      };
    });
  }

  /** The member an admin chose before, if there was a choice. */
  async chosen(workspaceId: string, name: string) {
    const { rows } = await this.db.query(
      'SELECT user_id FROM assignee_names WHERE workspace_id = $1 AND name_key = $2',
      [workspaceId, nameKey(name)]
    );
    return rows[0]?.user_id as string | null | undefined;
  }

  /** `null` means: this name is nobody here, do not match it. */
  async choose(
    workspaceId: string,
    actorId: string,
    name: string,
    userId: string | null
  ) {
    await this.db.transaction(async tx => {
      await ensureWorkspace(tx, workspaceId);
      await tx.query(
        `INSERT INTO assignee_names (workspace_id, name_key, name, user_id, set_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, name_key) DO UPDATE SET
           name = excluded.name, user_id = excluded.user_id,
           set_by = excluded.set_by, set_at = now()`,
        [workspaceId, nameKey(name), name, userId, actorId]
      );
      await audit(tx, workspaceId, actorId, 'assignee_names.set', {
        name,
        userId,
      });
    });
  }

  /** Back to the automatic match. */
  async clear(workspaceId: string, actorId: string, name: string) {
    await this.db.transaction(async tx => {
      await tx.query(
        'DELETE FROM assignee_names WHERE workspace_id = $1 AND name_key = $2',
        [workspaceId, nameKey(name)]
      );
      await audit(tx, workspaceId, actorId, 'assignee_names.clear', { name });
    });
  }
}
