import Fastify, { type FastifyInstance } from 'fastify';

import type { Config } from '../config.js';
import type { Database } from '../db/index.js';
import { ApiError } from '../errors.js';
import { errorInfo } from '../log.js';
import { type McpDeps, registerMcp } from '../mcp/server.js';
import { registerScreenUpload } from '../screens/routes.js';
import { registerSlackActions, type SlackActions } from '../slack/actions.js';
import { registerRoutes, type RouteDeps } from './routes.js';

export function buildApp(
  config: Config,
  db: Database,
  deps: Omit<RouteDeps, 'config' | 'db'> &
    Omit<McpDeps, 'config'> & { slackActions: SlackActions }
): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // The default serializers log method, address and status, no headers.
      redact: ['req.headers', 'headers', '*.cookie', '*.authorization'],
    },
    bodyLimit: 256 * 1024,
    // Only the nearest proxies may say who the client is.
    trustProxy: (_address: string, hop: number) =>
      hop < config.TRUST_PROXY_HOPS,
    requestTimeout: 60_000,
    routerOptions: { maxParamLength: 200 },
  });

  // `DELETE` and `POST` without a body are fine even with a JSON content type.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_request, body, done) => {
      if (body === '') return done(null, undefined);
      try {
        done(null, JSON.parse(body as string));
      } catch {
        done(new ApiError(400, 'BAD_REQUEST', 'The body is not valid JSON.'));
      }
    }
  );

  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header(
      'content-security-policy',
      "default-src 'none'; frame-ancestors 'none'"
    );
    reply.header('referrer-policy', 'no-referrer');
  });

  app.setNotFoundHandler((_request, reply) =>
    reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: 'Not found.' } })
  );
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      if (error.retryAfter) reply.header('retry-after', error.retryAfter);
      const { code, message } = error;
      return reply.code(error.status).send({ error: { code, message } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({
        error: { code: 'BAD_REQUEST', message: (error as Error).message },
      });
    }
    request.log.error(errorInfo(error), 'request failed');
    return reply.code(500).send({
      error: {
        code: 'INTERNAL',
        message: 'Something went wrong. Try again.',
      },
    });
  });

  /** The process is up. */
  app.get('/team-api/healthz', { logLevel: 'warn' }, async () => ({
    ok: true,
  }));
  /** The process can answer requests. */
  app.get('/team-api/readyz', { logLevel: 'warn' }, async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  registerRoutes(app, { ...deps, config, db });
  registerMcp(app, { ...deps, config });
  registerScreenUpload(app, config, deps.screens);
  registerSlackActions(app, config, deps.slackActions);
  return app;
}
