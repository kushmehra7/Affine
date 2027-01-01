import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config.js';
import { createService } from '../../src/service.js';
import {
  AFFINE_URL,
  BOT_EMAIL,
  createWorkspace,
  signIn,
  type User,
} from '../helpers/affine.js';
import { freshDatabase, TEST_DATABASE_URL } from '../helpers/db.js';
import { png } from '../helpers/png.js';

const PUBLIC = 'https://affine.example.test';
const TOKEN = 'upload-token-for-tests-0123456789abcdef';

let service: ReturnType<typeof createService>;
let base: string;
let ws: string;
let owner: User, asha: User, stranger: User;

beforeAll(async () => {
  await (await freshDatabase()).close();
  [owner, asha, stranger] = (await Promise.all(
    ['owner@example.test', 'm1@example.test', 'm2@example.test'].map(email =>
      signIn(email)
    )
  )) as [User, User, User];
  ws = await createWorkspace(owner, [asha]);
  service = createService(
    loadConfig({
      HOST: '127.0.0.1',
      PORT: '0',
      LOG_LEVEL: 'silent',
      DATABASE_URL: TEST_DATABASE_URL,
      AFFINE_URL,
      PUBLIC_URL: PUBLIC,
      AFFINE_BOT_EMAIL: BOT_EMAIL,
      AFFINE_BOT_PASSWORD: 'unused',
      AFFINE_WORKSPACE_IDS: ws,
      TEAM_SERVICE_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      SCREENS_UPLOAD_TOKEN: TOKEN,
      WORKER_ENABLED: 'false',
    })
  );
  base = await service.start();
});
afterAll(() => service?.stop());

const upload = (
  method: string,
  path: string,
  body: object | Buffer,
  token = TOKEN
) =>
  fetch(`${base}/team-api/v1/screens${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': Buffer.isBuffer(body) ? 'image/png' : 'application/json',
    },
    body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
  });
const member = (
  user: User | undefined,
  path: string,
  method = 'GET',
  body?: object
) =>
  fetch(`${base}/team-api/v1/workspaces/${ws}/screens${path}`, {
    method,
    headers: {
      ...(user && { cookie: user.cookie }),
      ...(body && { 'content-type': 'application/json' }),
      ...(method !== 'GET' && { origin: PUBLIC, 'x-team-api': '1' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });

describe('screens over HTTP', () => {
  const { data, hash } = png(360, 800, 'one');
  const set = {
    commit: 'abcdef1',
    takenAt: '2027-01-02T00:00:00+05:30',
    screens: [
      { key: 'orders/done', area: 'Orders', title: 'Order done', image: hash },
    ],
  };

  it('takes pictures from the job only', async () => {
    for (const token of [
      'wrong',
      owner.cookie.slice(0, 40).replaceAll(' ', ''),
    ]) {
      const answer = await upload('PUT', `/images/${hash}`, data, token);
      expect(answer.status).toBe(401);
    }
    expect((await upload('PUT', '/sets/mobile', set)).status).toBe(400);
    const missing = await upload('POST', '/missing', { images: [hash] });
    expect(await missing.json()).toEqual({ missing: [hash] });
    expect((await upload('PUT', `/images/${hash}`, data)).status).toBe(200);
    const big = Buffer.alloc(3 * 1024 * 1024 + 1);
    // The connection may be cut before the answer is read.
    const refused = await upload('PUT', `/images/${hash}`, big).catch(
      () => null
    );
    expect(refused?.status ?? 413).toBe(413);
    const done = await upload('PUT', '/sets/mobile', set);
    expect(await done.json()).toEqual({ screens: 1, changed: 1, removed: 0 });
  });

  it('shows them to members only', async () => {
    const list = await (await member(asha, '')).json();
    expect(list).toMatchObject({
      canRename: false,
      screens: [{ title: 'Order done', width: 360, height: 800, image: hash }],
    });
    const picture = await member(asha, `/images/${hash}`);
    expect(picture.headers.get('content-type')).toBe('image/png');
    expect(picture.headers.get('cache-control')).toContain('private');
    expect(Buffer.from(await picture.arrayBuffer()).equals(data)).toBe(true);
    for (const path of ['', `/images/${hash}`]) {
      expect((await member(stranger, path)).status).toBe(403);
      expect((await member(undefined, path)).status).toBe(401);
    }
    expect((await member(asha, '/images/..%2f..')).status).toBe(400);
  });

  it('lets members keep a picture, and admins rename a screen', async () => {
    const keep = { images: [hash] };
    expect((await member(asha, '/keep', 'POST', keep)).status).toBe(200);
    const name = { product: 'mobile', key: 'orders/done', title: 'All done' };
    expect((await member(asha, '', 'PATCH', name)).status).toBe(403);
    expect((await member(owner, '', 'PATCH', name)).status).toBe(200);
    expect(await (await member(owner, '')).json()).toMatchObject({
      canRename: true,
      screens: [{ title: 'All done' }],
    });
  });
});
