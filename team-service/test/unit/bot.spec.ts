import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type AffineApi, AffineError } from '../../src/affine/api.js';
import { Bot, memorySession } from '../../src/affine/bot.js';

const config = {
  AFFINE_BOT_EMAIL: 'bot@example.test',
  AFFINE_BOT_PASSWORD: 'x',
};
const signedOut = () => new AffineError('AUTHENTICATION_REQUIRED', 401, 'no');
let signIn: ReturnType<typeof vi.fn>;
const make = (store = memorySession()) =>
  new Bot({ signIn } as unknown as AffineApi, config, store);

beforeEach(() => {
  vi.useFakeTimers();
  let count = 0;
  signIn = vi.fn(async () => ({ cookie: `session-${++count}` }));
});
afterEach(() => void vi.useRealTimers());

it('signs in once and uses the session again after a restart', async () => {
  const store = memorySession();
  await make(store).auth();
  await expect(make(store).auth()).resolves.toEqual({ cookie: 'session-1' });
  expect(signIn).toHaveBeenCalledTimes(1);
});

it('signs in again when AFFiNE has ended the session', async () => {
  const store = memorySession();
  await store.save('old');
  const bot = make(store);
  const call = vi.fn(async (auth: any) => {
    if (auth.cookie === 'old') throw signedOut();
    return auth.cookie;
  });
  await expect(bot.run(call)).resolves.toBe('session-1');
  await expect(store.load()).resolves.toBe('session-1');
});

it('waits longer than the limit after a refused sign-in', async () => {
  signIn.mockRejectedValue(new AffineError('Too Many Requests', 429, 'slow'));
  const bot = make();
  for (let i = 0; i < 6; i++) {
    await expect(bot.auth()).rejects.toThrow();
    vi.advanceTimersByTime(10_000);
  }
  expect(signIn).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(20_000);
  signIn.mockResolvedValue({ cookie: 'fine' });
  await expect(bot.auth()).resolves.toEqual({ cookie: 'fine' });
});

it('does not send a wrong password over and over', async () => {
  signIn.mockRejectedValue(
    new AffineError('WRONG_SIGN_IN_CREDENTIALS', 401, 'no')
  );
  const bot = make();
  const call = vi.fn();
  await expect(bot.run(call)).rejects.toThrow();
  await expect(bot.run(call)).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
  expect(signIn).toHaveBeenCalledTimes(1);
});
