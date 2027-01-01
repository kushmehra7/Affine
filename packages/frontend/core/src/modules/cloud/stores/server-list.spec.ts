/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@toeverything/infra';
import { afterEach, expect, test, vi } from 'vitest';

import { GlobalStateService } from '../../storage';
import { BUILD_IN_SERVERS } from '../constant';
import type { ServerConfig } from '../types';
import { ServerListStore } from './server-list';

afterEach(() => vi.unstubAllGlobals());

const versionSeen = (stored: string | undefined, isSelfHosted: boolean) => {
  vi.stubGlobal('environment', { ...environment, isSelfHosted });
  const [server] = BUILD_IN_SERVERS;
  const config = { ...server!.config, version: stored } as ServerConfig;
  const framework = new Framework();
  framework.service(GlobalStateService, {
    globalState: { get: () => config },
  } as unknown as GlobalStateService);
  framework.store(ServerListStore, [GlobalStateService]);
  return framework.provider().get(ServerListStore).getServerConfig(server!.id)
    ?.version;
};

test('a version remembered from before an update does not stop the app', () => {
  expect(versionSeen('0.27.4', true)).toBe(BUILD_CONFIG.appVersion);
  expect(versionSeen(undefined, true)).toBe(BUILD_CONFIG.appVersion);
});

test('a current version, and other servers, are left alone', () => {
  expect(versionSeen('0.99.0', true)).toBe('0.99.0');
  expect(versionSeen('0.27.4', false)).toBe('0.27.4');
});
