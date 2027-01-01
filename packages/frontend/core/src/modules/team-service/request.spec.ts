import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';

import type { TeamServiceError } from './error';
import { requestTeamService, type TeamRequest } from './request';

const fetchMock = vi.fn();
const schema = z.object({ ok: z.boolean() });
const send = (request: Partial<TeamRequest<{ ok: boolean }>> = {}) =>
  requestTeamService('ws/1', '/me', { schema, ...request });
const problem = (request?: Partial<TeamRequest<{ ok: boolean }>>) =>
  send(request).then(
    () => null,
    (error: TeamServiceError) => error
  );
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), init);

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('reads from this origin only, without the header for writes', async () => {
  fetchMock.mockResolvedValue(json({ ok: true, added: 'later' }));
  expect(await send({ query: { from: 'a b', assigneeId: null } })).toEqual({
    ok: true,
  });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/team-api/v1/workspaces/ws%2F1/me?from=a+b');
  expect(init.credentials).toBe('same-origin');
  expect(init.headers).not.toHaveProperty('X-Team-Api');
});

test('encodes ids of names', async () => {
  fetchMock.mockResolvedValue(json({ ok: true }));
  const assigneeId = 'name:Zoë & Co = 100% #1+';
  await send({ query: { assigneeId } });
  const url = new URL(fetchMock.mock.calls[0][0], 'http://localhost');
  expect([...url.searchParams]).toEqual([['assigneeId', assigneeId]]);
  expect(url.hash).toBe('');
});

test.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
  '%s has the header that the service asks for',
  async method => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    await send({ method, body: { a: null } });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers['X-Team-Api']).toBe('1');
    expect(init.body).toBe('{"a":null}');
  }
);

test('keeps the message and code of the service', async () => {
  fetchMock.mockResolvedValue(
    json(
      { error: { code: 'TOO_MANY_REQUESTS', message: 'Slow down.' } },
      { status: 429, headers: { 'retry-after': '7' } }
    )
  );
  expect(await problem()).toMatchObject({
    problem: 'refused',
    status: 429,
    code: 'TOO_MANY_REQUESTS',
    message: 'Slow down.',
    retryAfter: 7,
  });
});

test.each([
  ['the web app answers instead', '<!doctype html>', 200, 'absent'],
  ['nothing is there', 'Not found', 404, 'absent'],
  ['the proxy finds no service', '', 502, 'unavailable'],
  ['the answer has another shape', '{"ok":"yes"}', 200, 'unavailable'],
])('%s', async (_, body, status, expected) => {
  fetchMock.mockResolvedValue(new Response(body, { status }));
  expect(await problem()).toMatchObject({ problem: expected });
});

test('is unavailable when offline and after the timeout', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  expect(await problem()).toMatchObject({ problem: 'unavailable' });

  fetchMock.mockImplementation(
    (_, { signal }: RequestInit) =>
      new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(signal!.reason))
      )
  );
  expect(await problem({ timeout: 10 })).toMatchObject({
    problem: 'unavailable',
  });
});

test('a cancelled request is no problem of the service', async () => {
  const controller = new AbortController();
  controller.abort(new Error('left the page'));
  expect(await problem({ signal: controller.signal })).toMatchObject({
    message: 'left the page',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
