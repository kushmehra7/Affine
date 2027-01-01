import { type AffineApi, AffineError, type DocRole } from '../affine/api.js';
import type { Database } from '../db/index.js';
import { errorInfo, type Logger } from '../log.js';
import { audit } from './service.js';

const PER_CALL = 200;
const CAN_EDIT = new Set<DocRole>(['Owner', 'Manager', 'Editor']);

export interface ViewOnlyResult {
  changed: number;
  /** The person cannot edit these, some of them not even open. */
  alreadyDone: number;
  /** Docs that person created. Their owner role is left alone. */
  ownDocs: string[];
  failed: { docId: string; reason: string }[];
  /** How many docs of this step were left as they are, by reason. */
  skipped: {
    alreadyViewOnly: number;
    /** They may comment at most, or cannot open the doc at all. */
    notEditable: number;
    own: number;
    failed: number;
    /** Only when undoing: somebody chose another role, or the doc is gone. */
    changedSince: number;
  };
  /** Docs after this step. */
  remaining: number;
  /** Pass it as `after` to go on. `null` when every doc had its turn. */
  next: string | null;
}

const emptyResult = (): ViewOnlyResult => ({
  changed: 0,
  alreadyDone: 0,
  ownDocs: [],
  failed: [],
  skipped: {
    alreadyViewOnly: 0,
    notEditable: 0,
    own: 0,
    failed: 0,
    changedSince: 0,
  },
  remaining: 0,
  next: null,
});

/**
 * One step through the docs in a fixed order. The place is the last doc that
 * had its turn, whatever came of it, so docs that fail cannot hold up others.
 */
function takeStep(docIds: Iterable<string>, after: string | undefined) {
  const left = [...new Set(docIds)]
    .sort()
    .filter(docId => after === undefined || docId > after);
  const step = left.slice(0, PER_CALL);
  const remaining = left.length - step.length;
  return { step, remaining, next: remaining ? step.at(-1)! : null };
}

/**
 * Makes a person view-only on existing docs with AFFiNE's own role for single
 * docs, "Reader". It calls the same public API as the share menu, with the
 * session of the owner who asks, so AFFiNE decides whether it is allowed.
 *
 * It is not a role for the workspace: new docs have to be added by calling it
 * again, and the person can still create docs and see the list of docs.
 */
export class ViewOnly {
  constructor(
    private readonly db: Database,
    private readonly api: AffineApi,
    private readonly log: Logger
  ) {}

  async docIds(workspaceId: string, userId: string): Promise<string[]> {
    const { rows } = await this.db.query(
      'SELECT doc_id FROM view_only_grants WHERE workspace_id = $1 AND user_id = $2 ORDER BY doc_id',
      [workspaceId, userId]
    );
    return rows.map(row => row.doc_id);
  }

  /** Everybody with docs that were made view-only here. */
  async people(
    workspaceId: string
  ): Promise<{ userId: string; docs: number }[]> {
    const { rows } = await this.db.query(
      `SELECT user_id, count(*) AS docs FROM view_only_grants
       WHERE workspace_id = $1 GROUP BY user_id ORDER BY user_id`,
      [workspaceId]
    );
    return rows.map(({ user_id, docs }) => ({ userId: user_id, docs }));
  }

  async apply(
    owner: { userId: string; auth: { cookie: string } },
    workspaceId: string,
    userId: string,
    { docIds, after }: { docIds?: string[]; after?: string } = {}
  ): Promise<ViewOnlyResult> {
    const all = docIds ?? (await this.api.allDocIds(owner.auth, workspaceId));
    const { step, remaining, next } = takeStep(all, after);
    const result = { ...emptyResult(), remaining, next };
    for (const docId of step) {
      try {
        const { grants, defaultRole } = await this.api.docAccess(
          owner.auth,
          workspaceId,
          docId
        );
        const role = grants.find(grant => grant.userId === userId)?.role;
        if (role === 'Owner') {
          result.ownDocs.push(docId);
          result.skipped.own++;
          continue;
        }
        // Only ever take rights away. On a private doc "Reader" would let the
        // person in, so docs they cannot edit anyway are left as they are.
        const now = role ?? defaultRole;
        if (!CAN_EDIT.has(now)) {
          result.alreadyDone++;
          if (now === 'Reader') result.skipped.alreadyViewOnly++;
          else result.skipped.notEditable++;
          continue;
        }
        // Stored first: if AFFiNE changes the role and the answer is lost, the
        // change can still be undone.
        await this.db.query(
          `INSERT INTO view_only_grants (workspace_id, user_id, doc_id, previous_role, set_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (workspace_id, user_id, doc_id) DO UPDATE SET
             previous_role = excluded.previous_role, set_by = excluded.set_by, set_at = now()`,
          [workspaceId, userId, docId, role ?? null, owner.userId]
        );
        await this.api.setDocRole(owner.auth, {
          workspaceId,
          docId,
          userId,
          role: 'Reader',
        });
        result.changed++;
      } catch (error) {
        result.failed.push({ docId, reason: this.reason(error) });
        result.skipped.failed++;
      }
    }
    await audit(this.db, workspaceId, owner.userId, 'view_only.apply', {
      userId,
      changed: result.changed,
      failed: result.failed.length,
    });
    return result;
  }

  /** Gives back the role each doc had before. */
  async undo(
    owner: { userId: string; auth: { cookie: string } },
    workspaceId: string,
    userId: string,
    { after }: { after?: string } = {}
  ): Promise<ViewOnlyResult> {
    const { rows } = await this.db.query(
      'SELECT doc_id, previous_role FROM view_only_grants WHERE workspace_id = $1 AND user_id = $2',
      [workspaceId, userId]
    );
    const roles = new Map<string, string | null>(
      rows.map(row => [row.doc_id, row.previous_role])
    );
    const { step, remaining, next } = takeStep(roles.keys(), after);
    const result = { ...emptyResult(), remaining, next };
    for (const docId of step) {
      const previous = roles.get(docId);
      try {
        const { grants } = await this.api.docAccess(
          owner.auth,
          workspaceId,
          docId
        );
        const role = grants.find(grant => grant.userId === userId)?.role;
        // Somebody chose another role since then: keep it.
        if (role === 'Reader') {
          await (previous
            ? this.api.setDocRole(owner.auth, {
                workspaceId,
                docId,
                userId,
                role: previous as DocRole,
              })
            : this.api.revokeDocRole(owner.auth, {
                workspaceId,
                docId,
                userId,
              }));
          result.changed++;
        } else {
          result.alreadyDone++;
          result.skipped.changedSince++;
        }
      } catch (error) {
        const gone =
          error instanceof AffineError && error.code === 'DOC_NOT_FOUND';
        if (!gone) {
          result.failed.push({ docId, reason: this.reason(error) });
          result.skipped.failed++;
          continue;
        }
        result.alreadyDone++;
        result.skipped.changedSince++;
      }
      await this.db.query(
        'DELETE FROM view_only_grants WHERE workspace_id = $1 AND user_id = $2 AND doc_id = $3',
        [workspaceId, userId, docId]
      );
    }
    await audit(this.db, workspaceId, owner.userId, 'view_only.undo', {
      userId,
      changed: result.changed,
      failed: result.failed.length,
    });
    return result;
  }

  private reason(error: unknown) {
    if (error instanceof AffineError)
      return error.denied ? 'AFFiNE did not allow it' : 'AFFiNE did not answer';
    this.log.error(errorInfo(error), 'view-only change failed');
    return 'Something went wrong';
  }
}
