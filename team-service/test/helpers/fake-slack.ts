import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeUser {
  id: string;
  name: string;
  email: string;
  title?: string;
  is_bot?: boolean;
}

export const FAKE_TOKEN = 'xoxb-fake-token-0123456789';

function problemWithElement(element: any) {
  if (!element.action_id || element.action_id.length > 255) return true;
  if (element.type === 'button')
    return element.text.text.length > 75 || element.value.length > 2000;
  return (
    element.type !== 'static_select' ||
    !element.options.length ||
    element.options.length > 100 ||
    element.options.some(
      ({ text, value }: any) =>
        !text.text || text.text.length > 75 || value.length > 150
    )
  );
}

/** Slack's limits for messages, as documented in January 2027. */
export function problemWithBlocks(blocks: any[]): string | undefined {
  if (!blocks.length || blocks.length > 50) return 'number of blocks';
  const ids = blocks.map(({ block_id }) => block_id).filter(Boolean);
  if (new Set(ids).size !== ids.length) return 'block_id twice';
  if (ids.some(id => id.length > 255)) return 'block_id';
  let characters = 0;
  for (const block of blocks) {
    if (block.type === 'header') {
      const { type, text } = block.text;
      if (type !== 'plain_text' || !text || text.length > 150) return 'header';
    } else if (block.type === 'section') {
      if (!block.text.text || block.text.text.length > 3000) return 'section';
      if (block.accessory && problemWithElement(block.accessory))
        return 'accessory';
    } else if (block.type === 'context') {
      if (!block.elements.length || block.elements.length > 10)
        return 'context';
      if (block.elements.some((item: any) => !item.text)) return 'context text';
    } else if (block.type === 'actions') {
      if (!block.elements.length || block.elements.length > 25)
        return 'actions';
      if (block.elements.some(problemWithElement)) return 'element';
    } else if (block.type === 'table') {
      if (!block.rows.length || block.rows.length > 100) return 'rows';
      const width = block.rows[0].length;
      for (const row of block.rows) {
        if (row.length !== width || width > 20) return 'columns';
        for (const cell of row) {
          const text =
            cell.type === 'raw_text'
              ? cell.text
              : cell.elements[0].elements
                  .map((part: any) => part.text)
                  .join('');
          if (!text) return 'empty cell';
          characters += text.length;
        }
      }
    } else {
      return `block ${block.type}`;
    }
  }
  return characters > 10_000 ? 'characters in tables' : undefined;
}

/** Just enough of Slack's Web API. Never talks to the real one. */
export async function startFakeSlack(users: FakeUser[] = []) {
  const state = {
    posts: [] as { channel: string; text: string; blocks?: any[] }[],
    /** Refuses every message with blocks, like a workspace without tables. */
    refuseBlocks: undefined as string | undefined,
    calls: [] as { method: string; at: number }[],
    /** What people were told after they pressed a button. */
    answers: [] as string[],
    channels: [
      { id: 'C0SUMMARY1', name: 'team-tasks' },
      { id: 'C0UPDATES1', name: 'task-updates' },
    ],
    /** Answers for the next calls: 429 with these seconds, or a status. */
    failNext: [] as { status: number; retryAfter?: number; hangUp?: boolean }[],
  };
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      const method = request.url!.split('/').pop()!;
      if (method === 'answer') {
        state.answers.push(JSON.parse(body).text);
        return void response.end('ok');
      }
      const params = new URLSearchParams(body);
      state.calls.push({ method, at: Date.now() });
      const send = (value: object, status = 200, headers = {}) => {
        response.writeHead(status, {
          'content-type': 'application/json',
          ...headers,
        });
        response.end(JSON.stringify(value));
      };
      const failure = state.failNext.shift();
      if (failure?.hangUp) return void request.socket.destroy();
      if (failure) {
        return send({ ok: false }, failure.status, {
          ...(failure.retryAfter !== undefined && {
            'retry-after': failure.retryAfter,
          }),
        });
      }
      if (request.headers.authorization !== `Bearer ${FAKE_TOKEN}`) {
        return send({ ok: false, error: 'invalid_auth' });
      }
      const profile = (user: FakeUser) => ({
        id: user.id,
        name: user.name.toLowerCase(),
        tz: 'Asia/Kolkata',
        is_bot: user.is_bot ?? false,
        profile: {
          real_name: user.name,
          email: user.email,
          title: user.title ?? '',
        },
      });
      switch (method) {
        case 'auth.test':
          return send({ ok: true, team_id: 'T1', user_id: 'UBOT00001' });
        case 'conversations.list':
          return send({ ok: true, channels: state.channels });
        case 'conversations.info': {
          const channel = state.channels.find(
            ({ id }) => id === params.get('channel')
          );
          return send(
            channel
              ? { ok: true, channel }
              : { ok: false, error: 'channel_not_found' }
          );
        }
        case 'conversations.members':
          return send({ ok: true, members: users.map(({ id }) => id) });
        case 'users.list':
          return send({ ok: true, members: users.map(profile) });
        case 'users.info': {
          const user = users.find(({ id }) => id === params.get('user'));
          return send(
            user
              ? { ok: true, user: profile(user) }
              : { ok: false, error: 'user_not_found' }
          );
        }
        case 'users.lookupByEmail': {
          const user = users.find(({ email }) => email === params.get('email'));
          return send(
            user
              ? { ok: true, user: profile(user) }
              : { ok: false, error: 'users_not_found' }
          );
        }
        case 'chat.postMessage': {
          const blocks = params.has('blocks')
            ? JSON.parse(params.get('blocks')!)
            : undefined;
          if (blocks && (state.refuseBlocks || problemWithBlocks(blocks))) {
            return send({
              ok: false,
              error: state.refuseBlocks ?? 'invalid_blocks',
            });
          }
          state.posts.push({
            channel: params.get('channel')!,
            text: params.get('text')!,
            ...(blocks && { blocks }),
          });
          return send({ ok: true });
        }
        default:
          return send({ ok: false, error: 'unknown_method' });
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    ...state,
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`,
    close: () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
