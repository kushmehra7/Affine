import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { AccessRegistry, createRegistry } from '../../src/access/registry.js';
import { decide } from '../../src/access/service.js';
import {
  fallbackSlackToken,
  loadConfig,
  servesWorkspace,
} from '../../src/config.js';
import { decrypt, deriveKey, encrypt } from '../../src/crypto.js';
import { RateLimit } from '../../src/http/rate-limit.js';
import { TtlCache } from '../../src/http/ttl-cache.js';

describe('stored secrets', () => {
  const key = randomBytes(32);

  it('come back only with the same key and context', () => {
    const stored = encrypt(key, 'slack-token:a', 'xoxb-secret');
    expect(stored).not.toContain('secret');
    expect(decrypt([randomBytes(32), key], 'slack-token:a', stored)).toBe(
      'xoxb-secret'
    );
    expect(() => decrypt([key], 'slack-token:b', stored)).toThrow();
    expect(() => decrypt([randomBytes(32)], 'slack-token:a', stored)).toThrow();
  });

  it('cannot be changed or cut', () => {
    const stored = encrypt(key, 'c', 'value');
    const parts = stored.split('.');
    const body = Buffer.from(parts[3]!, 'base64url');
    body[0]! ^= 1;
    const changed = [...parts.slice(0, 3), body.toString('base64url')].join(
      '.'
    );
    expect(() => decrypt([key], 'c', changed)).toThrow();
    expect(() => decrypt([key], 'c', parts.slice(0, 3).join('.'))).toThrow();
  });

  it('need the MCP token as well as the server key', () => {
    const stored = encrypt(deriveKey(key, 'token-1', 'mcp'), 'c', 'refresh');
    expect(decrypt([deriveKey(key, 'token-1', 'mcp')], 'c', stored)).toBe(
      'refresh'
    );
    expect(() =>
      decrypt([deriveKey(key, 'token-2', 'mcp')], 'c', stored)
    ).toThrow();
    expect(() => decrypt([key], 'c', stored)).toThrow();
  });
});

describe('configuration', () => {
  const env = {
    DATABASE_URL: 'postgres://x',
    AFFINE_URL: 'http://affine:3010/',
    PUBLIC_URL: 'https://docs.example.test/some/path',
    AFFINE_BOT_EMAIL: 'bot@example.test',
    AFFINE_BOT_PASSWORD: 'pw',
    AFFINE_WORKSPACE_IDS: 'ws-1, ws-2',
    TEAM_SERVICE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SLACK_BOT_TOKEN: 'xoxb-1',
  };

  it('normalizes addresses to origins', () => {
    const config = loadConfig(env);
    expect(config.AFFINE_URL).toBe('http://affine:3010');
    expect(config.PUBLIC_URL).toBe('https://docs.example.test');
  });

  it('names what is wrong without showing values', () => {
    const bad = {
      ...env,
      TEAM_SERVICE_ENCRYPTION_KEY: 'c2hvcnQ=',
      AFFINE_BOT_EMAIL: 'my-secret',
    };
    expect(() => loadConfig(bad)).toThrow(
      /TEAM_SERVICE_ENCRYPTION_KEY[\s\S]*32 bytes|32 bytes[\s\S]*/
    );
    try {
      loadConfig(bad);
    } catch (error) {
      expect(String(error)).not.toContain('my-secret');
      expect(String(error)).not.toContain('c2hvcnQ=');
    }
  });

  it('refuses a Slack address without https outside this computer', () => {
    expect(() =>
      loadConfig({ ...env, SLACK_API_URL: 'http://evil.test/api' })
    ).toThrow(/https/);
    expect(() =>
      loadConfig({ ...env, SLACK_API_URL: 'http://localhost:1/api' })
    ).not.toThrow();
  });

  it('gives the shared Slack token only to workspaces that are named', () => {
    const named = loadConfig(env);
    expect(servesWorkspace(named, 'ws-2')).toBe(true);
    expect(servesWorkspace(named, 'ws-3')).toBe(false);
    expect(fallbackSlackToken(named, 'ws-1')).toBe('xoxb-1');
    const open = loadConfig({ ...env, AFFINE_WORKSPACE_IDS: '*' });
    expect(servesWorkspace(open, 'ws-3')).toBe(true);
    expect(fallbackSlackToken(open, 'ws-3')).toBeUndefined();
  });
});

describe('access decisions', () => {
  const policy = {
    allowedRoles: ['Admin'],
    allowedUserIds: ['u1'],
    deniedUserIds: ['u2'],
  };
  const person = (userId: string, role: any = 'Collaborator') => ({
    userId,
    role,
  });

  it.each([
    ['an allowed role', person('x', 'Admin'), false, true],
    ['an allowed person', person('u1'), false, true],
    ['somebody else', person('x'), false, false],
    ['a service admin', person('x'), true, true],
    [
      'a denied person with an allowed role',
      person('u2', 'Admin'),
      false,
      false,
    ],
    ['a denied service admin', person('u2'), true, false],
    ['a denied owner', person('u2', 'Owner'), true, false],
    ['an unknown role', person('u1', 'Superuser'), true, false],
    ['nobody', person(''), true, false],
  ])('%s', (_name, subject, isServiceAdmin, expected) => {
    expect(decide(policy, subject, isServiceAdmin)).toBe(expected);
  });

  it('refuses an action nobody declared', () => {
    expect(decide(undefined, person('u1', 'Owner'), true)).toBe(false);
  });

  it('registers modules once and with their own prefix', () => {
    const action = {
      key: 'crm.view',
      label: 'View',
      defaultRoles: ['Owner' as const],
    };
    const registry = new AccessRegistry().register({
      module: 'crm',
      label: 'CRM',
      actions: [action],
    });
    expect(registry.action('crm.view')).toBe(action);
    expect(() =>
      registry.register({ module: 'crm', label: '', actions: [] })
    ).toThrow();
    expect(() =>
      registry.register({ module: 'hr', label: '', actions: [action] })
    ).toThrow();
    expect(createRegistry().action('dashboard.viewTeam')).toBeDefined();
  });
});

describe('answers kept for a moment', () => {
  it('never keep a failure', async () => {
    const cache = new TtlCache<number>(10_000);
    await expect(
      cache.get('k', () => Promise.reject(new Error('down')))
    ).rejects.toThrow();
    await expect(cache.get('k', () => Promise.resolve(1))).resolves.toBe(1);
    await expect(cache.get('k', () => Promise.resolve(2))).resolves.toBe(1);
  });

  it('do not hide a failure after they expire', async () => {
    const cache = new TtlCache<number>(0);
    await cache.get('k', () => Promise.resolve(1));
    await expect(
      cache.get('k', () => Promise.reject(new Error('down')))
    ).rejects.toThrow('down');
  });
});

it('limits calls per key', () => {
  const limit = new RateLimit(2);
  limit.hit('a');
  limit.hit('a');
  limit.hit('b');
  expect(() => limit.hit('a')).toThrow(/Too many/);
});
