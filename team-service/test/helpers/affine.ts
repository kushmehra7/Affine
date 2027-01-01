import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

import { io } from 'socket.io-client';
import * as Y from 'yjs';

export const AFFINE_URL =
  process.env.TEST_AFFINE_URL ?? 'http://localhost:3020';
/** Not m9: that account is the bot of the service running on this computer. */
export const BOT_EMAIL = process.env.TEST_BOT_EMAIL ?? 'm8@example.test';
const PASSWORD = process.env.TEST_AFFINE_PASSWORD ?? '';

export interface User {
  id: string;
  name: string;
  email: string;
  cookie: string;
}

export async function signIn(email: string): Promise<User> {
  const send = () =>
    fetch(`${AFFINE_URL}/api/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
  let response = await send();
  // Few sign-ins a minute are allowed, and every test file needs one.
  for (let i = 0; response.status === 429 && i < 5; i++) {
    await new Promise(resolve => setTimeout(resolve, 20_000));
    response = await send();
  }
  if (!response.ok) throw new Error(`sign-in of ${email}: ${response.status}`);
  const cookie = response.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  return { ...((await response.json()) as User), cookie };
}

export async function gql(
  user: User,
  query: string,
  variables: object = {}
): Promise<any> {
  const response = await fetch(`${AFFINE_URL}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: user.cookie },
    body: JSON.stringify({ query, variables }),
  });
  const body: any = await response.json();
  if (body.errors) throw new Error(body.errors[0].message);
  return body.data;
}

/** Invites people and accepts for them. */
export async function invite(owner: User, workspaceId: string, others: User[]) {
  const { inviteMembers } = await gql(
    owner,
    'mutation($id: String!, $emails: [String!]!) { inviteMembers(workspaceId: $id, emails: $emails) { email inviteId } }',
    { id: workspaceId, emails: others.map(({ email }) => email) }
  );
  for (const user of others) {
    const { inviteId } = inviteMembers.find(
      (invite: any) => invite.email === user.email
    );
    await gql(
      user,
      'mutation($id: String!) { acceptInviteById(inviteId: $id) }',
      { id: inviteId }
    );
  }
}

export async function createWorkspace(owner: User, others: User[]) {
  const { createWorkspace } = await gql(
    owner,
    'mutation { createWorkspace { id } }'
  );
  const id: string = createWorkspace.id;
  await invite(owner, id, others);
  return id;
}

export const setDefaultRole = (
  user: User,
  workspaceId: string,
  docId: string,
  role: string
) =>
  gql(
    user,
    'mutation($i: UpdateDocDefaultRoleInput!) { updateDocDefaultRole(input: $i) }',
    {
      i: { workspaceId, docId, role },
    }
  );

export const grantDocRole = (
  user: User,
  workspaceId: string,
  docId: string,
  userId: string,
  role: string
) =>
  gql(
    user,
    'mutation($i: GrantDocUserRolesInput!) { grantDocUserRoles(input: $i) }',
    {
      i: { workspaceId, docId, userIds: [userId], role },
    }
  );

/** Another AFFiNE client, independent of the service's own code. */
export async function openClient(user: User, workspaceId: string) {
  const socket = io(AFFINE_URL, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    extraHeaders: { cookie: user.cookie },
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(undefined));
    socket.once('connect_error', reject);
  });
  const space = { spaceType: 'workspace', spaceId: workspaceId };
  const call = async (event: string, payload: object) => {
    const answer = await socket.emitWithAck(event, payload);
    if (answer.error) throw new Error(`${event}: ${answer.error.name}`);
    return answer.data;
  };
  const join = (docId: string) =>
    call('space:join-batch', {
      spaces: [{ ...space, docId }],
      clientVersion: '0.27.5',
      protocolVersion: 1,
    });
  await join(workspaceId);
  return {
    async load(docId: string) {
      await join(docId);
      const doc = new Y.Doc();
      const missing = await call('space:load-doc', { ...space, docId }).then(
        data => data.missing,
        (error: Error) => {
          // A new workspace has no list of docs yet.
          if (/DOC_NOT_FOUND/.test(error.message)) return undefined;
          throw error;
        }
      );
      if (missing) Y.applyUpdate(doc, Buffer.from(missing, 'base64'));
      return doc;
    },
    push: (docId: string, update: Uint8Array) =>
      call('space:push-doc-update', {
        ...space,
        docId,
        update: Buffer.from(update).toString('base64'),
        intent: 'create',
      }),
    /** Loads the doc, changes it and sends only the change. */
    async change(docId: string, run: (doc: Y.Doc) => void) {
      const doc = await this.load(docId);
      const before = Y.encodeStateVector(doc);
      doc.transact(() => run(doc));
      await this.push(docId, Y.encodeStateAsUpdate(doc, before));
    },
    listPage(docId: string, title: string) {
      return this.change(workspaceId, doc => {
        const meta = doc.getMap('meta');
        if (!meta.has('pages')) meta.set('pages', new Y.Array());
        (meta.get('pages') as Y.Array<unknown>).push([
          new Y.Map<unknown>([
            ['id', docId],
            ['title', title],
            ['createDate', Date.now()],
          ]),
        ]);
      });
    },
    unlistPage(docId: string) {
      return this.change(workspaceId, doc => {
        const pages = doc.getMap('meta').get('pages') as Y.Array<
          Y.Map<unknown>
        >;
        pages.delete(
          pages.toArray().findIndex(page => page.get('id') === docId),
          1
        );
      });
    },
    deleteDoc: (docId: string) => call('space:delete-doc', { ...space, docId }),
    /** Resolves with the next live change of a doc that `load` has opened. */
    nextUpdate: (docId: string) =>
      new Promise<any>(resolve => {
        const listen = (message: any) => {
          if (message.docId !== docId) return;
          socket.off('space:broadcast-doc-updates', listen);
          resolve(message);
        };
        socket.on('space:broadcast-doc-updates', listen);
      }),
    close: () => void socket.disconnect(),
  };
}

/** Sits between the service and AFFiNE, to cut the line on purpose. */
export async function startProxy() {
  const target = new URL(AFFINE_URL);
  const sockets = new Set<Socket>();
  let up = true;
  const server = createServer(client => {
    if (!up) return void client.destroy();
    const upstream = connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const cut = () => sockets.forEach(socket => socket.destroy());
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    down: () => {
      up = false;
      cut();
    },
    up: () => void (up = true),
    close: () => {
      cut();
      return new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

export async function until<T>(
  what: string,
  check: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 15_000
): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
