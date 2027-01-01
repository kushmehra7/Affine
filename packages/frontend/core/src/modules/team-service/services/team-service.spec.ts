import { Framework } from '@toeverything/infra';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ModuleAccessService } from '../../module-access/services/module-access';
import { TeamServiceError } from '../error';
import type { TeamServiceStore } from '../stores/team-service';
import type { TeamMe } from '../types';
import { TeamService } from './team-service';

const KEY = 'dashboard.viewTeam';
const me = (changes: Partial<TeamMe> = {}): TeamMe => ({
  userId: 'u1',
  name: 'One',
  isOwner: false,
  isServiceAdmin: false,
  tasksOnly: false,
  access: [KEY],
  ...changes,
});
const down = new TeamServiceError('unavailable', 'down', 502);
const absent = new TeamServiceError('absent', 'none', 404);

function setup({
  accountId = 'u1' as string | null,
  remembered = null as boolean | null,
  getMe = vi.fn(),
} = {}) {
  const account$ = new BehaviorSubject(accountId);
  const changed$ = new Subject<void>();
  const store = {
    watchAccountId: () => account$,
    watchAccessChanged: () => changed$,
    getRemembered: vi.fn(() => remembered),
    remember: vi.fn(),
    getMe,
  };
  const framework = new Framework();
  framework.service(
    TeamService,
    () => new TeamService(store as unknown as TeamServiceStore)
  );
  framework.service(ModuleAccessService, [TeamService]);
  const provider = framework.provider();
  const team = provider.get(TeamService);
  const can = () => provider.get(ModuleAccessService).can(KEY).value;
  const lastKnown = () =>
    provider.get(ModuleAccessService).lastKnown(KEY).value;
  return { account$, can, changed$, getMe, lastKnown, store, team };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('TeamService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('asks nothing where the service is not used', async () => {
    const { can, getMe, team } = setup({ accountId: null });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(getMe).not.toHaveBeenCalled();
    expect(team.status$.value).toBe('off');
    expect(team.tasksOnly$.value).toBe(false);
    expect(can()).toBe(false);
  });

  test('holds until the first answer, then follows it', async () => {
    const getMe = vi.fn().mockResolvedValue(me({ tasksOnly: true }));
    const { can, store, team } = setup({ getMe });
    expect(team.tasksOnly$.value).toBe(null);
    expect(can()).toBe(false);
    await flush();
    expect(team.tasksOnly$.value).toBe(true);
    expect(can()).toBe(true);
    expect(store.remember).toHaveBeenCalledWith('u1', true);
  });

  test('stops holding after five seconds without an answer', async () => {
    const { team } = setup({ getMe: vi.fn(() => new Promise(() => {})) });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(team.tasksOnly$.value).toBe(null);
    await vi.advanceTimersByTimeAsync(200);
    expect(team.tasksOnly$.value).toBe(false);
  });

  test.each([
    [null, false],
    [false, false],
    [true, true],
  ])('when it is down, %s remembered gives %s', async (remembered, result) => {
    const getMe = vi.fn().mockRejectedValue(down);
    const { can, store, team } = setup({ getMe, remembered });
    await flush();
    expect(team.status$.value).toBe('unavailable');
    expect(team.tasksOnly$.value).toBe(result);
    expect(can()).toBe(false);
    expect(store.remember).not.toHaveBeenCalled();
  });

  test.each([
    absent,
    new TeamServiceError('refused', 'Not connected', 404, 'NOT_FOUND'),
  ])('without the service everything is normal', async error => {
    const getMe = vi.fn().mockRejectedValue(error);
    const { store, team } = setup({ getMe, remembered: true });
    await flush();
    expect(team.status$.value).toBe('absent');
    expect(team.tasksOnly$.value).toBe(false);
    expect(store.remember).toHaveBeenCalledWith('u1', false);
  });

  test('an outage hides entries but keeps the limit and open pages', async () => {
    const getMe = vi.fn().mockResolvedValueOnce(me({ tasksOnly: true }));
    const { can, lastKnown, team } = setup({ getMe });
    await flush();
    getMe.mockRejectedValueOnce(down);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(team.status$.value).toBe('unavailable');
    expect(team.tasksOnly$.value).toBe(true);
    expect(can()).toBe(false);
    expect(lastKnown()).toBe(true);

    getMe.mockResolvedValueOnce(me());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(team.tasksOnly$.value).toBe(false);
    expect(can()).toBe(true);
  });

  test('waits longer after each failure', async () => {
    const getMe = vi.fn().mockRejectedValue(down);
    setup({ getMe });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    // after 0, 1, 3, 7, 15 minutes, then every 10
    expect(getMe).toHaveBeenCalledTimes(9);
  });

  test('asks again when the access changes', async () => {
    const getMe = vi.fn().mockResolvedValue(me());
    const { can, changed$ } = setup({ getMe });
    await flush();
    getMe.mockResolvedValue(me({ access: [] }));
    changed$.next();
    await flush();
    expect(can()).toBe(false);
  });

  test('ignores an answer that belongs to the previous account', async () => {
    let answerFirst: (value: TeamMe) => void = () => {};
    const getMe = vi
      .fn()
      .mockReturnValueOnce(new Promise(r => (answerFirst = r)))
      .mockResolvedValueOnce(me({ userId: 'u2', access: [] }));
    const { account$, can, team } = setup({ getMe });
    account$.next('u2');
    answerFirst(me({ tasksOnly: true }));
    await flush();
    expect(can()).toBe(false);
    expect(team.tasksOnly$.value).toBe(false);
  });
});
