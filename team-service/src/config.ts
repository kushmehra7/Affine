import { readFileSync } from 'node:fs';

import { z } from 'zod';

const origin = z
  .string()
  .url()
  .transform(value => new URL(value).origin);

const isLocal = (url: URL) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

const milliseconds = (fallback: number) =>
  z.coerce.number().int().positive().default(fallback);

const key = z
  .string()
  .transform(value => Buffer.from(value, 'base64'))
  .refine(value => value.length === 32, 'must be 32 bytes, base64 encoded');

const Schema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  /** Number of reverse proxies in front of the service. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  DATABASE_URL: z.string().min(1),

  AFFINE_URL: origin,
  PUBLIC_URL: origin,
  AFFINE_CLIENT_VERSION: z.string().default('0.27.5'),
  AFFINE_BOT_EMAIL: z.string().email(),
  AFFINE_BOT_PASSWORD: z.string().min(1),
  /** Comma separated ids, or `*` for every workspace the bot has joined. */
  AFFINE_WORKSPACE_IDS: z
    .string()
    .transform(value =>
      value
        .split(',')
        .map(id => id.trim())
        .filter(Boolean)
    )
    .refine(ids => ids.length > 0, 'must name at least one workspace, or *')
    .refine(
      ids => ids.every(id => id === '*' || /^[A-Za-z0-9_-]{1,64}$/.test(id)),
      'contains an invalid workspace id'
    ),

  TEAM_SERVICE_ENCRYPTION_KEY: key,
  TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS: key.optional(),
  SLACK_BOT_TOKEN: z.string().startsWith('xoxb-').optional(),
  /** Of the Slack app. With it, personal messages have buttons. */
  SLACK_SIGNING_SECRET: z
    .string()
    .regex(/^[\w-]{16,200}$/, 'is not a signing secret')
    .optional(),
  SLACK_API_URL: z
    .string()
    .url()
    .default('https://slack.com/api')
    .refine(value => {
      const url = new URL(value);
      return url.protocol === 'https:' || isLocal(url);
    }, 'must use https'),

  /** For the job that sends pictures of screens. Without it nobody can. */
  SCREENS_UPLOAD_TOKEN: z
    .string()
    .regex(/^\S{32,400}$/, 'must be 32 characters or more, without spaces')
    .optional(),

  WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform(value => value === 'true'),
  SYNC_DEBOUNCE_MS: milliseconds(2_000),
  SYNC_BOARD_INTERVAL_MS: milliseconds(5_000),
  SYNC_OTHER_DOC_INTERVAL_MS: milliseconds(60_000),
  SYNC_CATCHUP_MS: milliseconds(300_000),
  NOTIFY_GROUP_MS: milliseconds(60_000),
  NOTIFY_TICK_MS: milliseconds(5_000),
  AUTH_CACHE_MS: z.coerce.number().int().min(0).max(60_000).default(15_000),
});

export type Config = z.infer<typeof Schema>;

/** Reads the environment. `NAME_FILE` may point to a file with the value. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const values: Record<string, string> = {};
  for (const name of Object.keys(Schema.shape)) {
    const file = env[`${name}_FILE`];
    const value = file ? readFileSync(file, 'utf8').trim() : env[name];
    if (value !== undefined && value !== '') values[name] = value;
  }
  const result = Schema.safeParse(values);
  if (!result.success) {
    // Only names and reasons: never print the values, some are secrets.
    const problems = result.error.issues.map(
      issue => `  ${issue.path.join('.')}: ${issue.message}`
    );
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

export const servesWorkspace = (config: Config, workspaceId: string) =>
  config.AFFINE_WORKSPACE_IDS.includes('*') ||
  config.AFFINE_WORKSPACE_IDS.includes(workspaceId);

/**
 * The token from the environment belongs to whoever runs the server, so only
 * workspaces they named may use it. With `*` anybody who can create a workspace
 * and invite the bot could otherwise post with it.
 */
export const fallbackSlackToken = (config: Config, workspaceId: string) =>
  config.AFFINE_WORKSPACE_IDS.includes(workspaceId)
    ? config.SLACK_BOT_TOKEN
    : undefined;
