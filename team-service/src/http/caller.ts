import type { FastifyReply, FastifyRequest } from 'fastify';

import type { Subject } from '../access/service.js';
import { type AffineApi, AffineError, type Member } from '../affine/api.js';
import { SyncConnection } from '../affine/sync.js';
import { type Config, servesWorkspace } from '../config.js';
import { sha256 } from '../crypto.js';
import {
  forbidden,
  notFound,
  unauthenticated,
  unavailable,
} from '../errors.js';
import { TtlCache } from './ttl-cache.js';

export interface Caller extends Subject {
  name: string;
  email: string;
  workspaceId: string;
  /** Their own AFFiNE session. Only sent back to AFFiNE. */
  auth: { cookie: string };
}

/** The only cookies that are passed on to AFFiNE. */
const SESSION_COOKIES = new Set([
  'affine_session',
  'affine_user_id',
  'affine_csrf_token',
]);

function sessionCookies(header: string | undefined) {
  const cookies = new Map<string, string>();
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at > 0 && SESSION_COOKIES.has(name) && /^[\w.%-]{1,300}$/.test(value)) {
      cookies.set(name, value);
    }
  }
  if (!cookies.has('affine_session')) throw unauthenticated();
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
}

/** What AFFiNE's answer means for the caller. Doubt is never a yes. */
export const affineProblem = (error: unknown) => {
  if (!(error instanceof AffineError)) return error;
  if (error.signedOut) return unauthenticated();
  if (error.denied)
    return forbidden('You do not have access to this workspace.');
  return unavailable(
    'AFFiNE did not answer, so your access could not be checked. Try again.'
  );
};

/**
 * Finds out who is calling by asking AFFiNE with the caller's own session.
 * User ids and roles from the request itself are never used.
 */
export class Callers {
  private readonly identities: TtlCache<Omit<Caller, 'auth' | 'workspaceId'>>;
  private readonly readable: TtlCache<Set<string>>;
  private readonly memberLists: TtlCache<Member[]>;

  constructor(
    private readonly api: AffineApi,
    private readonly config: Config
  ) {
    this.identities = new TtlCache(config.AUTH_CACHE_MS);
    this.readable = new TtlCache(config.AUTH_CACHE_MS);
    this.memberLists = new TtlCache(config.AUTH_CACHE_MS);
  }

  private key(auth: { cookie: string }, workspaceId: string) {
    return sha256(JSON.stringify([auth.cookie, workspaceId])).toString('hex');
  }

  async identify(
    request: FastifyRequest,
    reply: FastifyReply,
    workspaceId: string
  ) {
    if (!servesWorkspace(this.config, workspaceId)) {
      throw notFound('This workspace is not connected to the team service.');
    }
    const auth = { cookie: sessionCookies(request.headers.cookie) };
    const identity = await this.identities.get(
      this.key(auth, workspaceId),
      async () => {
        try {
          const { user, role } = await this.api.identify(
            auth,
            workspaceId,
            cookies => {
              // AFFiNE may renew the session here; the browser needs to know.
              const own = cookies.filter(cookie =>
                SESSION_COOKIES.has(cookie.split('=', 1)[0]!)
              );
              if (own.length) reply.header('set-cookie', own);
            }
          );
          return { userId: user.id, name: user.name, email: user.email, role };
        } catch (error) {
          throw affineProblem(error);
        }
      }
    );
    return { ...identity, workspaceId, auth } satisfies Caller;
  }

  async members(caller: Caller): Promise<Member[]> {
    return this.memberLists.get(
      this.key(caller.auth, caller.workspaceId),
      async () => {
        try {
          return await this.api.members(caller.auth, caller.workspaceId);
        } catch (error) {
          throw affineProblem(error);
        }
      }
    );
  }

  /** The docs AFFiNE lets this person read, asked with their own session. */
  async readableDocs(caller: Caller): Promise<Set<string>> {
    return this.readable.get(
      this.key(caller.auth, caller.workspaceId),
      async () => {
        try {
          return await readableDocs(
            this.config,
            caller.auth,
            caller.workspaceId
          );
        } catch (error) {
          throw affineProblem(error);
        }
      }
    );
  }
}

export async function readableDocs(
  config: Config,
  auth: { cookie: string } | { token: string },
  workspaceId: string
) {
  const sync = await SyncConnection.open(
    config.AFFINE_URL,
    config.AFFINE_CLIENT_VERSION,
    auth
  );
  try {
    await sync.join(workspaceId);
    return new Set((await sync.clocks(workspaceId)).keys());
  } finally {
    sync.close();
  }
}
