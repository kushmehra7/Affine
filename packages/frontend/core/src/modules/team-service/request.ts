import type { ZodType, ZodTypeDef } from 'zod';

import { TeamServiceError } from './error';

export interface TeamRequest<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | null | undefined>;
  schema: ZodType<T, ZodTypeDef, unknown>;
  signal?: AbortSignal;
  /** In milliseconds. */
  timeout?: number;
}

const retryAfterOf = (response: Response) => {
  const seconds = Number(response.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds) ? seconds : null;
};

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/** An answer that is not the service's own: a proxy, or AFFiNE's web app. */
function foreignAnswer(response: Response) {
  return response.status >= 500 || response.status === 429
    ? new TeamServiceError(
        'unavailable',
        'The team service did not answer.',
        response.status,
        null,
        retryAfterOf(response)
      )
    : new TeamServiceError(
        'absent',
        'There is no team service here.',
        response.status
      );
}

/** Always a path of this origin, so the session cookie goes nowhere else. */
export async function requestTeamService<T>(
  workspaceId: string,
  path: string,
  { method = 'GET', body, query, schema, signal, timeout }: TeamRequest<T>
): Promise<T> {
  signal?.throwIfAborted();
  const params = new URLSearchParams(
    Object.entries(query ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  ).toString();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeout ?? 30_000);

  try {
    let response: Response;
    let answer: unknown;
    try {
      response = await globalThis.fetch(
        `/team-api/v1/workspaces/${encodeURIComponent(workspaceId)}${path}${params && `?${params}`}`,
        {
          method,
          credentials: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            ...(method === 'GET' ? {} : { 'X-Team-Api': '1' }),
            ...(body === undefined
              ? {}
              : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }
      );
      answer = await readJson(response);
    } catch {
      signal?.throwIfAborted();
      throw new TeamServiceError(
        'unavailable',
        'The team service cannot be reached.'
      );
    }
    // Reading the body may have been cut off.
    signal?.throwIfAborted();
    if (controller.signal.aborted) {
      throw new TeamServiceError(
        'unavailable',
        'The team service took too long to answer.'
      );
    }

    if (!response.ok) {
      const error = (
        answer as { error?: { code?: unknown; message?: unknown } }
      )?.error;
      if (
        typeof error?.code !== 'string' ||
        typeof error.message !== 'string'
      ) {
        throw foreignAnswer(response);
      }
      throw new TeamServiceError(
        'refused',
        error.message,
        response.status,
        error.code,
        retryAfterOf(response)
      );
    }
    if (answer === undefined) throw foreignAnswer(response);
    const parsed = schema.safeParse(answer);
    if (!parsed.success) {
      console.error('Unexpected answer from the team service', parsed.error);
      throw new TeamServiceError(
        'unavailable',
        'The team service sent an unexpected answer.',
        response.status
      );
    }
    return parsed.data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
