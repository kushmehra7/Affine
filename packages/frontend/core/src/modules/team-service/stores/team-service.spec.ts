import { Framework } from '@toeverything/infra';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { TeamServiceStore } from './team-service';

const DAY = 24 * 60 * 60 * 1000;
const fetchMock = vi.fn();

function setup({
  flavour = 'affine-cloud',
  isSharedMode = false,
  baseUrl = 'https://docs.example.com/',
} = {}) {
  const state = new Map<string, unknown>();
  const server = {
    baseUrl,
    account$: new BehaviorSubject({ id: 'u1' }),
  };
  const framework = new Framework();
  framework.store(
    TeamServiceStore,
    () =>
      new TeamServiceStore(
        {
          workspace: { id: 'ws', flavour, openOptions: { isSharedMode } },
        } as any,
        { server, server$: new BehaviorSubject(server) } as any,
        {
          get: (key: string) => state.get(key),
          set: (key: string, value: unknown) => state.set(key, value),
        } as any
      )
  );
  const store = framework.provider().get(TeamServiceStore);
  let account: string | null | undefined;
  store.watchAccountId().subscribe(value => (account = value));
  return { account, store };
}

beforeEach(() => {
  vi.stubGlobal('location', { origin: 'https://docs.example.com' });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetchMock.mockReset();
});

test('is used for workspaces on the server of this page', () => {
  expect(setup().account).toBe('u1');
});

test.each([
  ['local workspaces', { flavour: 'local' }],
  ['shared pages', { isSharedMode: true }],
  ['other servers', { baseUrl: 'https://app.affine.pro' }],
])('is not used for %s', async (_, options) => {
  const { account, store } = setup(options);
  expect(account).toBe(null);
  await expect(store.getMe()).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('remembers for one account, and a limit for a week', () => {
  vi.useFakeTimers();
  const { store } = setup();
  expect(store.getRemembered('u1')).toBe(null);
  store.remember('u1', true);
  expect(store.getRemembered('u1')).toBe(true);
  expect(store.getRemembered('u2')).toBe(null);
  vi.advanceTimersByTime(8 * DAY);
  expect(store.getRemembered('u1')).toBe(null);
  store.remember('u1', false);
  vi.advanceTimersByTime(80 * DAY);
  expect(store.getRemembered('u1')).toBe(false);
});
