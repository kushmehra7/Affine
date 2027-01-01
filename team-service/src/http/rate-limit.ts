import { ApiError } from '../errors.js';

const MAX_KEYS = 20_000;

/** At most `limit` calls per window and key, in this process. */
export class RateLimit {
  private readonly windows = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000
  ) {}

  hit(key: string) {
    const now = Date.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      if (this.windows.size >= MAX_KEYS) {
        for (const [old, { resetAt }] of this.windows) {
          if (resetAt <= now) this.windows.delete(old);
        }
        if (this.windows.size >= MAX_KEYS) this.windows.clear();
      }
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    }
    if (++window.count > this.limit) {
      const seconds = Math.ceil((window.resetAt - now) / 1000);
      throw new ApiError(
        429,
        'TOO_MANY_REQUESTS',
        `Too many requests. Try again in ${seconds} seconds.`,
        seconds
      );
    }
  }
}
