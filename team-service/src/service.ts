import { createRegistry } from './access/registry.js';
import { AccessService } from './access/service.js';
import { ViewOnly } from './access/view-only.js';
import { AffineApi } from './affine/api.js';
import { Bot, storedSession } from './affine/bot.js';
import { AssigneeNames } from './assignees/service.js';
import { OnBehalf } from './cards/behalf.js';
import { CardService } from './cards/service.js';
import type { Config } from './config.js';
import { Database } from './db/index.js';
import { migrate } from './db/migrate.js';
import { buildApp } from './http/app.js';
import { Callers } from './http/caller.js';
import { errorInfo } from './log.js';
import { McpTokens } from './mcp/tokens.js';
import { McpTools } from './mcp/tools.js';
import { ScreenService } from './screens/service.js';
import { SlackActions } from './slack/actions.js';
import { SlackService } from './slack/service.js';
import { TrackerStore } from './tracker/store.js';
import { Leader } from './worker/leader.js';
import { Notifier } from './worker/notifier.js';
import { Watcher } from './worker/watcher.js';

/** Puts all parts together. Nothing runs before `start`. */
export function createService(config: Config) {
  const db = new Database(config.DATABASE_URL, error =>
    app.log.warn(errorInfo(error), 'database connection lost')
  );
  const api = new AffineApi(config.AFFINE_URL, config.AFFINE_CLIENT_VERSION);
  const bot = new Bot(api, config, storedSession(db, config));
  const access = new AccessService(db, createRegistry());
  const slack = new SlackService(db, config);
  const store = new TrackerStore(db);
  const names = new AssigneeNames(db, config.AFFINE_BOT_EMAIL);
  // The logger belongs to the app, which needs the other parts first.
  const log = {
    debug: (data: object, message?: string) => app.log.debug(data, message),
    info: (data: object, message?: string) => app.log.info(data, message),
    warn: (data: object, message?: string) => app.log.warn(data, message),
    error: (data: object, message?: string) => app.log.error(data, message),
  };
  const behalf = new OnBehalf();
  const watcher = new Watcher(
    { config, api, bot, db, store, access, log, behalf },
    config.AFFINE_WORKSPACE_IDS
  );
  const notifier = new Notifier({
    config,
    db,
    bot,
    slack,
    names,
    access,
    log,
    docAccess: (workspaceId, docId) =>
      bot.run(auth => api.docAccess(auth, workspaceId, docId)),
  });
  const leader = new Leader(db, log, {
    async start() {
      watcher.start();
      await notifier.start();
    },
    async stop() {
      await Promise.all([notifier.stop(), watcher.stop()]);
    },
  });
  const onChanged = (workspaceId: string) => watcher.request(workspaceId);
  const tokens = new McpTokens(db, api, config, log);
  const cards = new CardService({
    config,
    db,
    api,
    access,
    names,
    onChanged,
  });
  const app = buildApp(config, db, {
    callers: new Callers(api, config),
    access,
    viewOnly: new ViewOnly(db, api, log),
    slack,
    names,
    store,
    cards,
    screens: new ScreenService(db),
    slackActions: new SlackActions({
      config,
      db,
      api,
      bot,
      access,
      slack,
      cards,
      behalf,
      log,
    }),
    tokens,
    tools: new McpTools({ config, db, api, access, names, cards, onChanged }),
    isWatching: () => watcher.connected,
  });

  return {
    app,
    db,
    async start() {
      await migrate(db);
      const address = await app.listen({
        host: config.HOST,
        port: config.PORT,
      });
      if (config.WORKER_ENABLED) leader.start();
      return address;
    },
    async stop() {
      await app.close();
      if (config.WORKER_ENABLED) await leader.stop();
      await db.close();
    },
  };
}
