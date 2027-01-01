import { io, type Socket } from 'socket.io-client';

import { type AffineAuth, AffineError } from './api.js';

const TIMEOUT_MS = 20_000;

/**
 * Protocol 1 is what the 0.27.5 app speaks. Joining with 2 can move the
 * workspace to a newer format that the app cannot open, so never send it.
 */
const PROTOCOL_VERSION = 1;

export interface Invalidation {
  workspaceId: string;
  /** Docs were created or removed, or somebody's access changed. */
  inventoryChanged: boolean;
}

/** AFFiNE's public sync protocol: only the calls this service needs. */
export class SyncConnection {
  private constructor(
    private readonly socket: Socket,
    private readonly clientVersion: string
  ) {}

  static async open(
    url: string,
    clientVersion: string,
    auth: AffineAuth
  ): Promise<SyncConnection> {
    const socket = io(url, {
      transports: ['websocket'],
      forceNew: true,
      // The owner of the connection decides when to try again.
      reconnection: false,
      timeout: TIMEOUT_MS,
      ...('cookie' in auth
        ? { extraHeaders: { cookie: auth.cookie } }
        : { auth: { tokenType: 'jwt', token: auth.token } }),
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', () =>
          reject(
            new AffineError('UNREACHABLE', 503, 'AFFiNE sync did not connect')
          )
        );
        // AFFiNE drops connections without a valid session.
        socket.once('disconnect', () =>
          reject(
            new AffineError('AUTHENTICATION_REQUIRED', 401, 'Not signed in')
          )
        );
      });
    } catch (error) {
      socket.disconnect();
      throw error;
    }
    return new SyncConnection(socket, clientVersion);
  }

  get connected() {
    return this.socket.connected;
  }

  onInvalidation(listener: (event: Invalidation) => void) {
    this.socket.on('space:broadcast-doc-invalidation', message => {
      if (message?.spaceType === 'workspace') {
        listener({
          workspaceId: String(message.spaceId),
          inventoryChanged: message.inventoryChanged === true,
        });
      }
    });
  }

  /** Every change of the docs that are open, with the person it came from. */
  onDocChange(
    listener: (change: {
      workspaceId: string;
      docId: string;
      at: number;
      editor?: string;
    }) => void
  ) {
    this.socket.on('space:broadcast-doc-updates', message => {
      if (message?.spaceType !== 'workspace') return;
      listener({
        workspaceId: String(message.spaceId),
        docId: String(message.docId),
        at: Number(message.timestamp),
        editor:
          typeof message.editor === 'string' && message.editor
            ? message.editor
            : undefined,
      });
    });
  }

  onClose(listener: (reason: string) => void) {
    this.socket.on('disconnect', listener);
  }

  close() {
    this.socket.disconnect();
  }

  private async call<T>(event: string, payload: object): Promise<T> {
    let answer: any;
    try {
      answer = await this.socket
        .timeout(TIMEOUT_MS)
        .emitWithAck(event, payload);
    } catch {
      throw new AffineError(
        'UNREACHABLE',
        503,
        `AFFiNE did not answer ${event}`
      );
    }
    if (answer?.error || !answer?.data) {
      const { name, status, message } = answer?.error ?? {};
      throw new AffineError(
        String(name ?? 'SYNC_ERROR'),
        Number(status) || 502,
        String(message ?? `AFFiNE refused ${event}`).slice(0, 300)
      );
    }
    return answer.data as T;
  }

  /** Needed before anything else, and again for every doc that is loaded. */
  async join(workspaceId: string, docId = workspaceId) {
    const { success } = await this.call<{ success: boolean }>(
      'space:join-batch',
      {
        spaces: [{ spaceType: 'workspace', spaceId: workspaceId, docId }],
        clientVersion: this.clientVersion,
        protocolVersion: PROTOCOL_VERSION,
      }
    );
    if (!success) {
      throw new AffineError(
        'UNSUPPORTED_CLIENT_VERSION',
        400,
        'AFFiNE refused this client version'
      );
    }
  }

  /**
   * Last change of every doc this account can read, optionally only the ones
   * changed after `since`. Docs without read access are left out by AFFiNE.
   */
  async clocks(workspaceId: string, since?: number) {
    const clocks = await this.call<Record<string, number>>(
      'space:load-doc-timestamps',
      { spaceType: 'workspace', spaceId: workspaceId, timestamp: since }
    );
    return new Map(Object.entries(clocks));
  }

  /** `keepOpen`: go on receiving the changes of this doc afterwards. */
  async load(workspaceId: string, docId: string, keepOpen = false) {
    await this.join(workspaceId, docId);
    try {
      const { missing, timestamp } = await this.call<{
        missing: string;
        timestamp: number;
      }>('space:load-doc', {
        spaceType: 'workspace',
        spaceId: workspaceId,
        docId,
      });
      return { update: Buffer.from(missing, 'base64'), clock: timestamp };
    } finally {
      // Live events of most docs are not needed: they carry the content.
      if (!keepOpen) this.leave(workspaceId, docId);
    }
  }

  leave(workspaceId: string, docId: string) {
    if (docId === workspaceId || !this.connected) return;
    this.socket.emit('space:leave-batch', {
      spaceType: 'workspace',
      spaceId: workspaceId,
      docIds: [docId],
    });
  }

  /** Changes an existing doc. AFFiNE checks that this account may edit it. */
  async update(workspaceId: string, docId: string, update: Uint8Array) {
    await this.join(workspaceId, docId);
    const { timestamp } = await this.call<{ timestamp: number }>(
      'space:push-doc-update',
      {
        spaceType: 'workspace',
        spaceId: workspaceId,
        docId,
        update: Buffer.from(update).toString('base64'),
        intent: 'update',
      }
    );
    return timestamp;
  }
}
