import type { Configuration as RspackDevServerConfiguration } from '@rspack/dev-server';

export const RSPACK_SUPPORTED_PACKAGES = [
  '@affine/admin',
  '@affine/web',
  '@affine/mobile',
  '@affine/ios',
  '@affine/android',
  '@affine/electron-renderer',
  '@affine/server',
  '@affine/reader',
] as const;

const rspackSupportedPackageSet = new Set<string>(RSPACK_SUPPORTED_PACKAGES);

export function isRspackSupportedPackageName(name: string) {
  return rspackSupportedPackageSet.has(name);
}

export function assertRspackSupportedPackageName(name: string) {
  if (isRspackSupportedPackageName(name)) {
    return;
  }

  throw new Error(
    `Rspack bundling currently supports: ${Array.from(RSPACK_SUPPORTED_PACKAGES).join(', ')}. Unsupported package: ${name}.`
  );
}

// Another server, for example the official one: http://localhost:3020
const AFFINE_SERVER = process.env.AFFINE_SERVER_URL ?? 'http://127.0.0.1:3010';

export const DEFAULT_DEV_SERVER_CONFIG: RspackDevServerConfiguration = {
  // The dev accounts have public passwords, so stay on this machine by default.
  host: process.env.AFFINE_DEV_HOST ?? '127.0.0.1',
  allowedHosts: 'all',
  hot: false,
  liveReload: true,
  compress: !process.env.CI,
  setupExitSignals: true,
  client: {
    overlay: process.env.DISABLE_DEV_OVERLAY === 'true' ? false : undefined,
    logging: process.env.CI ? 'none' : 'error',
    // see: https://webpack.js.org/configuration/dev-server/#websocketurl
    // must be an explicit ws/wss URL because custom protocols (e.g. assets://)
    // cannot be used to construct WebSocket endpoints in Electron
    webSocketURL: 'ws://127.0.0.1:8080/ws',
  },
  historyApiFallback: {
    rewrites: [
      {
        from: /.*/,
        to: () => {
          return process.env.SELF_HOSTED === 'true'
            ? '/selfhost.html'
            : '/index.html';
        },
      },
    ],
  },
  proxy: [
    {
      // our own service, see team-service/README.md
      context: '/team-api',
      target: process.env.TEAM_SERVICE_URL ?? 'http://127.0.0.1:8787',
    },
    {
      context: '/api',
      target: AFFINE_SERVER,
    },
    {
      context: '/socket.io',
      target: AFFINE_SERVER,
      ws: true,
    },
    {
      context: '/graphql',
      target: AFFINE_SERVER,
    },
  ],
};
