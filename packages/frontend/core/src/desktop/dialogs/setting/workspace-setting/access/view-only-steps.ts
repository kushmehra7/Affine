import {
  TeamServiceError,
  type ViewOnlyResult,
} from '@affine/core/modules/team-service';

export interface ViewOnlySummary {
  changed: number;
  /** Not editable for the person anyway, or changed by somebody since. */
  already: number;
  /** Created by the person, so their role was left alone. */
  ownDocs: number;
  failed: number;
  remaining: number;
}

const MAX_WAITS = 10;

const wait = (seconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, seconds * 1000);
    signal.addEventListener('abort', abort, { once: true });
  });

/**
 * The service handles 200 docs per request. This goes through all of them and
 * waits when the service asks for a pause.
 */
export async function runViewOnlySteps(
  step: (after: string | null) => Promise<ViewOnlyResult>,
  signal: AbortSignal,
  onProgress: (summary: ViewOnlySummary) => void
): Promise<void> {
  const total = { changed: 0, already: 0, ownDocs: 0, failed: 0 };
  let after: string | null = null;
  let waits = 0;
  for (;;) {
    signal.throwIfAborted();
    let result: ViewOnlyResult;
    try {
      result = await step(after);
    } catch (error) {
      if (
        error instanceof TeamServiceError &&
        error.status === 429 &&
        waits++ < MAX_WAITS
      ) {
        await wait(Math.min(error.retryAfter ?? 15, 60), signal);
        continue;
      }
      throw error;
    }
    waits = 0;
    total.changed += result.changed;
    total.already += result.alreadyDone;
    total.ownDocs += result.ownDocs.length;
    total.failed += result.failed.length;
    onProgress({ ...total, remaining: result.remaining });
    if (result.next === null || result.next === after) return;
    after = result.next;
  }
}
