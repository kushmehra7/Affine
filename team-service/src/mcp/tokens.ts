import { randomBytes, randomUUID } from 'node:crypto';

import { audit } from '../access/service.js';
import {
  type AffineApi,
  type AffineAuth,
  AffineError,
  type DeviceSession,
} from '../affine/api.js';
import type { Config } from '../config.js';
import { decrypt, deriveKey, encrypt, sha256 } from '../crypto.js';
import { type Database, ensureWorkspace, type Row } from '../db/index.js';
import {
  badRequest,
  notFound,
  unauthenticated,
  unavailable,
} from '../errors.js';
import { errorInfo, type Logger } from '../log.js';

export type McpScope = 'read' | 'read_write';

const PREFIX = 'tsmcp_';
const FORMAT = /^tsmcp_[A-Za-z0-9_-]{43}$/;
const MAX_ACTIVE_PER_PERSON = 10;
/** AFFiNE ends a device session after 180 days, whatever happens. */
export const MAX_DAYS = 180;

export interface McpPrincipal {
  tokenId: string;
  workspaceId: string;
  userId: string;
  scope: McpScope;
  /** The person's own AFFiNE session, for this call. */
  auth: { token: string };
}

const publicToken = (row: Row) => ({
  id: row.id as string,
  name: row.name as string,
  scope: row.scope as McpScope,
  hint: row.hint as string,
  createdAt: row.created_at.toISOString() as string,
  expiresAt: row.expires_at.toISOString() as string,
  lastUsedAt: (row.last_used_at?.toISOString() ?? null) as string | null,
  revokedAt: (row.revoked_at?.toISOString() ?? null) as string | null,
  revokedReason: row.revoked_reason as string | null,
  status: (row.revoked_at
    ? 'revoked'
    : row.expires_at.getTime() <= Date.now()
      ? 'expired'
      : 'active') as 'active' | 'expired' | 'revoked',
});

/**
 * Tokens for AI assistants. Each one acts through an AFFiNE device session of
 * its own, opened when the person creates the token.
 *
 * The database holds a hash of the token and the session's refresh token. The
 * latter is encrypted with a key made from the server key and the token itself,
 * so it can only be read during a call that presents the token.
 */
export class McpTokens {
  private readonly sessions = new Map<
    string,
    { token: string; expiresAt: number }
  >();
  private readonly renewals = new Map<string, Promise<string>>();

  constructor(
    private readonly db: Database,
    private readonly api: AffineApi,
    private readonly config: Config,
    private readonly log: Logger
  ) {}

  private sessionKey(token: string) {
    return deriveKey(
      this.config.TEAM_SERVICE_ENCRYPTION_KEY,
      token,
      'mcp-affine-session'
    );
  }

  /** Also accepts the previous server key after a rotation. */
  private openRefreshToken(row: Row, token: string) {
    const { TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS: old } = this.config;
    const keys = [this.sessionKey(token)];
    if (old) keys.push(deriveKey(old, token, 'mcp-affine-session'));
    return decrypt(keys, `mcp-session:${row.id}`, row.refresh_encrypted);
  }

  async list(workspaceId: string, userId: string) {
    const { rows } = await this.db.query(
      'SELECT * FROM mcp_tokens WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 100',
      [workspaceId, userId]
    );
    return rows.map(publicToken);
  }

  async create(
    person: { workspaceId: string; userId: string; auth: AffineAuth },
    input: { name: string; scope: McpScope; expiresInDays: number }
  ) {
    const { workspaceId, userId, auth } = person;
    const { rows: active } = await this.db.query(
      `SELECT count(*) AS count FROM mcp_tokens
       WHERE workspace_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
      [workspaceId, userId]
    );
    if (active[0]!.count >= MAX_ACTIVE_PER_PERSON) {
      throw badRequest(
        `You have ${MAX_ACTIVE_PER_PERSON} active tokens. Revoke one first.`
      );
    }
    const session = await this.api.openDeviceSession(
      auth,
      `Team service: ${input.name}`
    );
    const id = randomUUID();
    const token = PREFIX + randomBytes(32).toString('base64url');
    try {
      const { user } = await this.api.identify(
        { token: session.accessToken },
        workspaceId
      );
      if (user.id !== userId)
        throw new Error('AFFiNE opened a session for somebody else');
      const expiresAt = new Date(
        Math.min(
          Date.now() + input.expiresInDays * 86_400_000,
          session.absoluteExpiresAt.getTime()
        )
      );
      const row = await this.db.transaction(async tx => {
        await ensureWorkspace(tx, workspaceId);
        const { rows } = await tx.query(
          `INSERT INTO mcp_tokens (id, workspace_id, user_id, name, scope, token_hash, hint,
             expires_at, affine_session_id, refresh_encrypted)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [
            id,
            workspaceId,
            userId,
            input.name,
            input.scope,
            sha256(token),
            `…${token.slice(-4)}`,
            expiresAt,
            session.sessionId,
            encrypt(
              this.sessionKey(token),
              `mcp-session:${id}`,
              session.refreshToken
            ),
          ]
        );
        await audit(tx, workspaceId, userId, 'mcp.token.create', {
          id,
          scope: input.scope,
        });
        return rows[0]!;
      });
      this.remember(id, session);
      return { ...publicToken(row), token };
    } catch (error) {
      // Do not leave a session behind that nobody can see here.
      await this.api
        .revokeDeviceSession({ token: session.accessToken }, session.sessionId)
        .catch(() => {});
      throw error;
    }
  }

  /** Ends the token here first, then its AFFiNE session with the caller's own. */
  async revoke(
    person: { workspaceId: string; userId: string; auth: AffineAuth },
    id: string
  ) {
    const { rows } = await this.db.query(
      `UPDATE mcp_tokens SET revoked_at = coalesce(revoked_at, now()),
         revoked_reason = coalesce(revoked_reason, 'revoked by the owner of the token'),
         refresh_encrypted = NULL
       WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING *`,
      [id, person.workspaceId, person.userId]
    );
    const row = rows[0];
    if (!row) throw notFound('There is no such token.');
    this.sessions.delete(id);
    await audit(
      this.db,
      person.workspaceId,
      person.userId,
      'mcp.token.revoke',
      { id }
    );
    const sessionEnded = await this.api
      .revokeDeviceSession(person.auth, row.affine_session_id)
      .then(() => true)
      .catch((error: unknown) => {
        this.log.warn(
          { ...errorInfo(error), tokenId: id },
          'AFFiNE session not ended'
        );
        return false;
      });
    return { ...publicToken(row), affineSessionEnded: sessionEnded };
  }

  async authenticate(header: string | undefined): Promise<McpPrincipal> {
    const refused = () =>
      unauthenticated('This token is not valid, has expired or was revoked.');
    const token = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
    if (!token || !FORMAT.test(token)) throw refused();
    const { rows } = await this.db.query(
      `SELECT * FROM mcp_tokens
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [sha256(token)]
    );
    const row = rows[0];
    if (!row) throw refused();
    const accessToken = await this.accessToken(row, token);
    if (!row.last_used_at || Date.now() - row.last_used_at.getTime() > 60_000) {
      await this.db.query(
        'UPDATE mcp_tokens SET last_used_at = now() WHERE id = $1',
        [row.id]
      );
    }
    return {
      tokenId: row.id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      scope: row.scope,
      auth: { token: accessToken },
    };
  }

  /** The next call gets a new access token. */
  forgetSession(tokenId: string) {
    this.sessions.delete(tokenId);
  }

  private remember(id: string, session: DeviceSession) {
    this.sessions.set(id, {
      token: session.accessToken,
      expiresAt: session.accessExpiresAt,
    });
  }

  private async accessToken(row: Row, token: string): Promise<string> {
    const known = this.sessions.get(row.id);
    if (known && known.expiresAt - Date.now() > 60_000) return known.token;
    // AFFiNE ends a session whose refresh token is used twice: one at a time.
    let renewal = this.renewals.get(row.id);
    if (!renewal) {
      renewal = this.renew(row.id, token).finally(() =>
        this.renewals.delete(row.id)
      );
      this.renewals.set(row.id, renewal);
    }
    return renewal;
  }

  private async renew(id: string, token: string): Promise<string> {
    return this.db.withLock(`mcp-session:${id}`, async client => {
      // The attempt id is stored first. If the answer gets lost, the same id is
      // sent again and AFFiNE repeats its answer.
      const { rows } = await client.query(
        `UPDATE mcp_tokens SET refresh_attempt = coalesce(refresh_attempt, gen_random_uuid())
         WHERE id = $1 AND revoked_at IS NULL RETURNING *`,
        [id]
      );
      const row = rows[0];
      if (!row?.refresh_encrypted)
        throw unauthenticated('This token was revoked.');
      let session: DeviceSession;
      try {
        session = await this.api.refreshDeviceSession(
          this.openRefreshToken(row, token),
          row.refresh_attempt
        );
      } catch (error) {
        if (!(error instanceof AffineError)) throw error;
        if (error.status !== 401) {
          throw unavailable('AFFiNE did not answer. Try again.');
        }
        await client.query(
          `UPDATE mcp_tokens SET revoked_at = now(), refresh_encrypted = NULL,
             revoked_reason = 'the AFFiNE session behind it has ended' WHERE id = $1`,
          [id]
        );
        throw unauthenticated(
          'The AFFiNE session behind this token has ended. Create a new token.'
        );
      }
      await client.query(
        'UPDATE mcp_tokens SET refresh_encrypted = $2, refresh_attempt = NULL WHERE id = $1',
        [
          id,
          encrypt(
            this.sessionKey(token),
            `mcp-session:${id}`,
            session.refreshToken
          ),
        ]
      );
      this.remember(id, session);
      return session.accessToken;
    });
  }
}
