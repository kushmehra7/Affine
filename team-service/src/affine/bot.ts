import type { Config } from '../config.js';
import { decrypt, encrypt } from '../crypto.js';
import type { Queryable } from '../db/index.js';
import {
  type AffineApi,
  type AffineAuth,
  AffineError,
  type Member,
} from './api.js';

const MEMBERS_TTL_MS = 60_000;

/**
 * AFFiNE allows five sign-ins a minute for an account and also counts the ones
 * it refuses. Trying again within the minute would keep the bot out for good.
 */
const SIGN_IN_PAUSE_MS = 70_000;

/** Where the session is kept between restarts. */
export interface SessionStore {
  load(): Promise<string | undefined>;
  save(cookie: string): Promise<void>;
}

export const memorySession = (): SessionStore => {
  let kept: string | undefined;
  return {
    load: async () => kept,
    save: async cookie => void (kept = cookie),
  };
};

/** In the database, encrypted and bound to the account. */
export const storedSession = (
  db: Queryable,
  config: Pick<
    Config,
    | 'AFFINE_BOT_EMAIL'
    | 'TEAM_SERVICE_ENCRYPTION_KEY'
    | 'TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS'
  >
): SessionStore => {
  const context = `bot-session:${config.AFFINE_BOT_EMAIL}`;
  const { TEAM_SERVICE_ENCRYPTION_KEY: key } = config;
  const old = config.TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS;
  return {
    async load() {
      const { rows } = await db.query(
        'SELECT cookie_encrypted FROM bot_session'
      );
      if (!rows[0]) return undefined;
      try {
        return decrypt(
          old ? [key, old] : [key],
          context,
          rows[0].cookie_encrypted
        );
      } catch {
        // Another key or another account: sign in again.
        return undefined;
      }
    },
    async save(cookie) {
      await db.query(
        `INSERT INTO bot_session (cookie_encrypted) VALUES ($1)
         ON CONFLICT (only_one) DO UPDATE
           SET cookie_encrypted = excluded.cookie_encrypted, saved_at = now()`,
        [encrypt(key, context, cookie)]
      );
    },
  };
};

/** The bot account. Signs in only when AFFiNE has ended its session. */
export class Bot {
  private session?: Promise<{ cookie: string }>;
  private rejected?: string;
  private signInAfter = 0;
  private readonly memberCache = new Map<
    string,
    { at: number; members: Member[] }
  >();

  constructor(
    private readonly api: AffineApi,
    private readonly config: Pick<
      Config,
      'AFFINE_BOT_EMAIL' | 'AFFINE_BOT_PASSWORD'
    >,
    private readonly store: SessionStore = memorySession()
  ) {}

  auth(): Promise<{ cookie: string }> {
    if (!this.session) {
      const session = this.open();
      this.session = session;
      session.then(
        ({ cookie }) => (this.rejected = cookie),
        () => {
          if (this.session === session) this.session = undefined;
        }
      );
    }
    return this.session;
  }

  private async open(): Promise<{ cookie: string }> {
    const kept = await this.store.load();
    // After `forgetSession` the last session is known not to work.
    if (kept && kept !== this.rejected) return { cookie: kept };
    if (Date.now() < this.signInAfter) {
      throw new AffineError(
        'TOO_MANY_REQUESTS',
        429,
        'Waiting before the bot signs in again'
      );
    }
    try {
      const session = await this.api.signIn(
        this.config.AFFINE_BOT_EMAIL,
        this.config.AFFINE_BOT_PASSWORD
      );
      await this.store.save(session.cookie);
      return session;
    } catch (error) {
      // A wrong password counts as well.
      if (error instanceof AffineError && error.status < 500) {
        this.signInAfter = Date.now() + SIGN_IN_PAUSE_MS;
      }
      throw error;
    }
  }

  /** The session did not work: the next call signs in again. */
  forgetSession() {
    this.session = undefined;
  }

  async run<T>(call: (auth: AffineAuth) => Promise<T>): Promise<T> {
    const session = this.auth();
    try {
      return await call(await session);
    } catch (error) {
      if (!(error instanceof AffineError) || !error.signedOut) throw error;
      if (this.session !== undefined && this.session !== session) {
        return await call(await this.session);
      }
      // A refused password must not be sent again right away.
      await session;
      this.forgetSession();
      return await call(await this.auth());
    }
  }

  /** People who are members now. Never served from an old answer on failure. */
  async members(workspaceId: string): Promise<Member[]> {
    const cached = this.memberCache.get(workspaceId);
    if (cached && Date.now() - cached.at < MEMBERS_TTL_MS)
      return cached.members;
    const members = await this.run(auth => this.api.members(auth, workspaceId));
    this.memberCache.set(workspaceId, { at: Date.now(), members });
    return members;
  }

  forgetMembers(workspaceId: string) {
    this.memberCache.delete(workspaceId);
  }
}
