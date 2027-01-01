/**
 * - `refused`: the service answered with an error. Its message is for people.
 * - `absent`: nothing on this domain answers for the service, or it does not
 *   serve this workspace.
 * - `unavailable`: no usable answer: offline, a timeout, or the service is down.
 */
export type TeamServiceProblem = 'refused' | 'absent' | 'unavailable';

export class TeamServiceError extends Error {
  override readonly name = 'TeamServiceError';

  constructor(
    readonly problem: TeamServiceProblem,
    message: string,
    readonly status: number | null = null,
    readonly code: string | null = null,
    /** In seconds, when there were too many requests. */
    readonly retryAfter: number | null = null
  ) {
    super(message);
  }
}
