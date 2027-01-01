import { randomUUID } from 'node:crypto';

/** How a request to AFFiNE is authenticated. */
export type AffineAuth = { cookie: string } | { token: string };

export type WorkspaceRole = 'Owner' | 'Admin' | 'Collaborator' | 'External';
export const WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  'Owner',
  'Admin',
  'Collaborator',
  'External',
];

export type DocRole =
  | 'Owner'
  | 'Manager'
  | 'Editor'
  | 'Commenter'
  | 'Reader'
  | 'External'
  | 'None';

export interface Member {
  id: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  role: WorkspaceRole;
}

export interface Identity {
  user: { id: string; name: string; email: string };
  role: WorkspaceRole;
}

export interface DocAccess {
  defaultRole: DocRole;
  /** Everybody with a role of their own, the doc's owner included. */
  grants: { userId: string; role: DocRole }[];
}

export interface DeviceSession {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  sessionId: string;
  absoluteExpiresAt: Date;
}

export class AffineError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message);
  }

  /** AFFiNE answered, and the answer is no. Anything else may be temporary. */
  get denied() {
    return (
      this.status === 401 ||
      this.status === 403 ||
      this.status === 404 ||
      /DENIED|FORBIDDEN|AUTHENTICATION|NOT_FOUND|REVOKED|NOT_IN_SPACE/.test(
        this.code
      )
    );
  }

  get signedOut() {
    return this.status === 401 || /AUTHENTICATION|REVOKED/.test(this.code);
  }
}

const TIMEOUT_MS = 15_000;
const PAGE = 100;

export class AffineApi {
  constructor(
    readonly url: string,
    readonly clientVersion: string
  ) {}

  private async request(
    path: string,
    init: {
      method?: string;
      auth?: AffineAuth;
      headers?: object;
      body?: unknown;
    }
  ) {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-affine-version': this.clientVersion,
      ...init.headers,
    };
    if (init.auth && 'cookie' in init.auth) headers.cookie = init.auth.cookie;
    if (init.auth && 'token' in init.auth) {
      headers.authorization = `Bearer ${init.auth.token}`;
    }
    let response: Response;
    let body: any;
    try {
      response = await fetch(new URL(path, this.url), {
        method: init.method ?? 'POST',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await response.text();
      body = text ? JSON.parse(text) : {};
    } catch {
      throw new AffineError('UNREACHABLE', 503, 'AFFiNE did not answer');
    }
    if (!response.ok) {
      throw new AffineError(
        String(body?.code ?? body?.name ?? 'HTTP_ERROR'),
        response.status,
        `AFFiNE answered ${response.status}`
      );
    }
    return { body, setCookies: response.headers.getSetCookie() };
  }

  async graphql<T>(
    auth: AffineAuth,
    query: string,
    variables: object = {},
    onCookies?: (cookies: string[]) => void
  ): Promise<T> {
    const { body, setCookies } = await this.request('/graphql', {
      auth,
      body: { query, variables },
    });
    const error = body?.errors?.[0];
    if (error || !body?.data) {
      const extensions = error?.extensions ?? {};
      throw new AffineError(
        String(extensions.name ?? extensions.code ?? 'GRAPHQL_ERROR'),
        Number(extensions.status) || 502,
        String(error?.message ?? 'AFFiNE returned no data').slice(0, 300)
      );
    }
    if (setCookies.length) onCookies?.(setCookies);
    return body.data as T;
  }

  /** Who the session belongs to and their role. Throws when AFFiNE says no. */
  async identify(
    auth: AffineAuth,
    workspaceId: string,
    onCookies?: (cookies: string[]) => void
  ): Promise<Identity> {
    const data = await this.graphql<{
      currentUser: Identity['user'] | null;
      workspace: { role: WorkspaceRole } | null;
    }>(
      auth,
      `query teamServiceIdentity($id: String!) {
        currentUser { id name email }
        workspace(id: $id) { role }
      }`,
      { id: workspaceId },
      onCookies
    );
    const role = data.workspace?.role;
    if (!data.currentUser?.id || !role || !WORKSPACE_ROLES.includes(role)) {
      throw new AffineError('ACCESS_DENIED', 403, 'No role in this workspace');
    }
    return { user: data.currentUser, role };
  }

  async members(auth: AffineAuth, workspaceId: string): Promise<Member[]> {
    const members: Member[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const data = await this.graphql<{
        workspace: { members: (Member & { status: string })[] };
      }>(
        auth,
        `query teamServiceMembers($id: String!, $skip: Int!, $take: Int!) {
          workspace(id: $id) {
            members(skip: $skip, take: $take) { id name email avatarUrl role status }
          }
        }`,
        { id: workspaceId, skip, take: PAGE }
      );
      const page = data.workspace.members;
      for (const { status, ...member } of page) {
        if (status === 'Accepted') {
          members.push({ ...member, name: member.name ?? 'Unnamed' });
        }
      }
      if (page.length < PAGE) return members;
    }
  }

  async joinedWorkspaces(auth: AffineAuth): Promise<string[]> {
    const data = await this.graphql<{ workspaces: { id: string }[] }>(
      auth,
      'query teamServiceWorkspaces { workspaces { id } }'
    );
    return data.workspaces.map(({ id }) => id);
  }

  async docAccess(
    auth: AffineAuth,
    workspaceId: string,
    docId: string
  ): Promise<DocAccess> {
    const grants: DocAccess['grants'] = [];
    for (let after: string | undefined; ;) {
      const data = await this.graphql<{
        workspace: {
          doc: {
            defaultRole: DocRole;
            grantedUsersList: {
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
              edges: { node: { role: DocRole; user: { id: string } } }[];
            };
          };
        };
      }>(
        auth,
        `query teamServiceDocAccess($id: String!, $docId: String!, $page: PaginationInput!) {
          workspace(id: $id) {
            doc(docId: $docId) {
              defaultRole
              grantedUsersList(pagination: $page) {
                pageInfo { hasNextPage endCursor }
                edges { node { role user { id } } }
              }
            }
          }
        }`,
        { id: workspaceId, docId, page: { first: PAGE, after } }
      );
      const { defaultRole, grantedUsersList: list } = data.workspace.doc;
      for (const { node } of list.edges) {
        grants.push({ userId: node.user.id, role: node.role });
      }
      after = list.pageInfo.endCursor ?? undefined;
      if (!list.pageInfo.hasNextPage || !after) return { defaultRole, grants };
    }
  }

  /** What this account may do with a doc, as AFFiNE itself decides it. */
  async docPermissions(auth: AffineAuth, workspaceId: string, docId: string) {
    const data = await this.graphql<{
      workspace: {
        doc: {
          permissions: Record<
            'Doc_Read' | 'Doc_Update' | 'Doc_Comments_Create',
            boolean
          >;
        };
      };
    }>(
      auth,
      `query teamServiceDocPermissions($id: String!, $docId: String!) {
        workspace(id: $id) {
          doc(docId: $docId) {
            permissions { Doc_Read Doc_Update Doc_Comments_Create }
          }
        }
      }`,
      { id: workspaceId, docId }
    );
    const { permissions } = data.workspace.doc;
    return {
      read: permissions.Doc_Read === true,
      update: permissions.Doc_Update === true,
      comment: permissions.Doc_Comments_Create === true,
    };
  }

  /** Every doc of the workspace. AFFiNE allows this to the owner only. */
  async allDocIds(auth: AffineAuth, workspaceId: string): Promise<string[]> {
    const ids: string[] = [];
    for (let after: string | undefined; ;) {
      const data = await this.graphql<{
        workspace: {
          docs: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            edges: { node: { id: string } }[];
          };
        };
      }>(
        auth,
        `query teamServiceDocs($id: String!, $page: PaginationInput!) {
          workspace(id: $id) {
            docs(pagination: $page) {
              pageInfo { hasNextPage endCursor }
              edges { node { id } }
            }
          }
        }`,
        { id: workspaceId, page: { first: PAGE, after } }
      );
      const { docs } = data.workspace;
      ids.push(...docs.edges.map(({ node }) => node.id));
      after = docs.pageInfo.endCursor ?? undefined;
      if (!docs.pageInfo.hasNextPage || !after) return ids;
    }
  }

  async setDocRole(
    auth: AffineAuth,
    input: {
      workspaceId: string;
      docId: string;
      userId: string;
      role: DocRole;
    }
  ) {
    await this.graphql(
      auth,
      `mutation teamServiceSetDocRole($input: UpdateDocUserRoleInput!) {
        updateDocUserRole(input: $input)
      }`,
      { input }
    );
  }

  async revokeDocRole(
    auth: AffineAuth,
    input: { workspaceId: string; docId: string; userId: string }
  ) {
    await this.graphql(
      auth,
      `mutation teamServiceRevokeDocRole($input: RevokeDocUserRoleInput!) {
        revokeDocUserRoles(input: $input)
      }`,
      { input }
    );
  }

  /** Signs in with a password. Only used for the bot account. */
  async signIn(email: string, password: string): Promise<{ cookie: string }> {
    const { setCookies } = await this.request('/api/auth/sign-in', {
      body: { email, password },
    });
    const cookie = setCookies
      .map(value => value.split(';', 1)[0]!)
      .filter(value => value.startsWith('affine_'))
      .join('; ');
    if (!cookie.includes('affine_session=')) {
      throw new AffineError('NO_SESSION', 502, 'AFFiNE returned no session');
    }
    return { cookie };
  }

  /**
   * Opens a separate device session for the person behind `auth`, the way
   * AFFiNE's own apps do after "open in app". It is listed under the name given
   * here in their AFFiNE sessions and can be revoked there on its own.
   */
  async openDeviceSession(
    auth: AffineAuth,
    deviceName: string
  ): Promise<DeviceSession> {
    const native = { 'x-affine-client-kind': 'native' };
    const { body: start } = await this.request(
      '/api/auth/open-app/sign-in-code',
      { auth, body: {} }
    );
    const { body: signedIn } = await this.request(
      '/api/auth/open-app/sign-in',
      {
        headers: native,
        body: { code: start.code },
      }
    );
    const { body } = await this.request('/api/auth/session/exchange', {
      headers: native,
      body: {
        code: signedIn.exchangeCode,
        // One per session, so that none of them replaces another.
        installationId: randomUUID(),
        platform: 'electron',
        deviceName: deviceName.slice(0, 200),
      },
    });
    return toDeviceSession(body);
  }

  /** The same attempt id may be sent again when the answer was lost. */
  async refreshDeviceSession(refreshToken: string, attemptId: string) {
    const { body } = await this.request('/api/auth/session/refresh', {
      headers: {
        'x-affine-client-kind': 'native',
        'x-affine-refresh-attempt': attemptId,
      },
      body: { refreshToken },
    });
    return toDeviceSession(body);
  }

  /** Ends one device session, as the person it belongs to. */
  async revokeDeviceSession(auth: AffineAuth, sessionId: string) {
    await this.request(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      auth,
      headers: 'cookie' in auth ? csrfHeader(auth.cookie) : {},
    });
  }
}

const csrfHeader = (cookie: string): Record<string, string> => {
  const token = /(?:^|;\s*)affine_csrf_token=([^;]+)/.exec(cookie)?.[1];
  return token ? { 'x-affine-csrf-token': token } : {};
};

const toDeviceSession = (body: any): DeviceSession => {
  if (!body?.accessToken || !body.refreshToken || !body.session?.id) {
    throw new AffineError('NO_SESSION', 502, 'AFFiNE returned no session');
  }
  return {
    accessToken: body.accessToken,
    accessExpiresAt: Date.now() + Number(body.expiresIn) * 1000,
    refreshToken: body.refreshToken,
    refreshExpiresAt: new Date(body.refreshExpiresAt),
    sessionId: body.session.id,
    absoluteExpiresAt: new Date(body.session.absoluteExpiresAt),
  };
};
