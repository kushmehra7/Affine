import { Store } from '@toeverything/infra';
import { map } from 'rxjs';

import type { GlobalStateService } from '../../storage';
import { BUILD_IN_SERVERS } from '../constant';
import { normalizeServerBaseUrl } from '../server-url';
import type { ServerConfig, ServerMetadata } from '../types';
import { isSupportedServerVersion } from './server-config';

export class ServerListStore extends Store {
  constructor(private readonly globalStateService: GlobalStateService) {
    super();
  }

  watchServerList() {
    return this.globalStateService.globalState
      .watch<ServerMetadata[]>('serverList')
      .pipe(
        map(servers => {
          const serverList = [...BUILD_IN_SERVERS, ...(servers ?? [])];
          return serverList;
        })
      );
  }

  getServerList() {
    return [
      ...BUILD_IN_SERVERS,
      ...(this.globalStateService.globalState.get<ServerMetadata[]>(
        'serverList'
      ) ?? []),
    ];
  }

  addServer(server: ServerMetadata, serverConfig: ServerConfig) {
    const oldServers =
      this.globalStateService.globalState.get<ServerMetadata[]>('serverList') ??
      [];
    const normalizedBaseUrl = normalizeServerBaseUrl(server.baseUrl);
    const normalizedServer = {
      ...server,
      baseUrl: normalizedBaseUrl,
    };

    if (
      oldServers.some(
        s => normalizeServerBaseUrl(s.baseUrl) === normalizedBaseUrl
      )
    ) {
      throw new Error(
        'Server with same base url already exists, ' + normalizedBaseUrl
      );
    }

    this.updateServerConfig(normalizedServer.id, serverConfig);
    this.globalStateService.globalState.set<ServerMetadata[]>('serverList', [
      ...oldServers,
      normalizedServer,
    ]);
  }

  removeServer(serverId: string) {
    const oldServers =
      this.globalStateService.globalState.get<ServerMetadata[]>('serverList') ??
      [];

    this.globalStateService.globalState.set<ServerMetadata[]>(
      'serverList',
      oldServers.filter(server => server.id !== serverId)
    );
  }

  watchServerConfig(serverId: string) {
    return this.globalStateService.globalState
      .watch<ServerConfig>(`serverConfig:${serverId}`)
      .pipe(map(config => this.resolveConfig(serverId, config)));
  }

  getServerConfig(serverId: string) {
    return this.resolveConfig(
      serverId,
      this.globalStateService.globalState.get<ServerConfig>(
        `serverConfig:${serverId}`
      )
    );
  }

  /**
   * On our own server this app and the server are updated together, but the
   * browser still remembers the version from before the update. Going by it
   * would end the first visit with an error page. The real version is fetched
   * and checked at every start anyway.
   */
  private resolveConfig(serverId: string, stored?: ServerConfig | null) {
    const builtIn = BUILD_IN_SERVERS.find(server => server.id === serverId);
    const config = stored ?? builtIn?.config;
    return config &&
      builtIn &&
      environment.isSelfHosted &&
      !isSupportedServerVersion(config.version)
      ? { ...config, version: BUILD_CONFIG.appVersion }
      : config;
  }

  updateServerConfig(serverId: string, config: ServerConfig) {
    this.globalStateService.globalState.set<ServerConfig>(
      `serverConfig:${serverId}`,
      config
    );
  }
}
