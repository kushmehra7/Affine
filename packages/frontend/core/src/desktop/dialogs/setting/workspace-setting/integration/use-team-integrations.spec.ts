/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { LiveData } from '@toeverything/infra';
import { expect, test, vi } from 'vitest';

const services = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('@affine/core/modules/team-service', () => ({ TeamService: 'team' }));
vi.mock('@affine/core/modules/module-access', () => ({
  ModuleAccessService: 'access',
}));
vi.mock('@toeverything/infra', async importOriginal => ({
  ...(await importOriginal<object>()),
  useService: (token: string) => services[token],
}));

import { useTeamIntegrations } from './use-team-integrations';

test('an outage hides all cards except the open one', () => {
  const isReady$ = new LiveData(false);
  const me$ = new LiveData<object | null>(null);
  const granted$ = new LiveData<string[]>([]);
  services.team = { isReady$, me$ };
  services.access = {
    lastKnown: (key: string) => granted$.map(keys => keys.includes(key)),
  };
  const { result, rerender } = renderHook(
    ({ opened }) => [...useTeamIntegrations(opened)],
    { initialProps: { opened: null as string | null } }
  );
  expect(result.current).toEqual([]);

  act(() => {
    me$.next({});
    granted$.next(['slack.viewPeople']);
    isReady$.next(true);
  });
  expect(result.current).toEqual(['slack', 'task-assistant']);

  rerender({ opened: 'slack' });
  act(() => isReady$.next(false));
  expect(result.current).toEqual(['slack']);
  rerender({ opened: null });
  expect(result.current).toEqual([]);

  act(() => {
    isReady$.next(true);
    granted$.next(['slack.personal']);
  });
  expect(result.current).toEqual(['slack-personal', 'task-assistant']);

  // service admins match the names on boards there
  act(() => me$.next({ isServiceAdmin: true }));
  expect(result.current).toContain('slack');
});
