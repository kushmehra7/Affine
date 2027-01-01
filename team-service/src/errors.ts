/** An error whose message is safe to show to the caller. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number
  ) {
    super(message);
  }
}

export const badRequest = (message: string) =>
  new ApiError(400, 'BAD_REQUEST', message);
export const unauthenticated = (message = 'Sign in to AFFiNE first.') =>
  new ApiError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'You do not have access to this.') =>
  new ApiError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Not found.') =>
  new ApiError(404, 'NOT_FOUND', message);
export const unavailable = (message: string) =>
  new ApiError(503, 'UNAVAILABLE', message);
