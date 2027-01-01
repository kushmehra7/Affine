import { setTimeout as sleep } from 'node:timers/promises';

import type { AccessService } from '../access/service.js';
import { type AffineApi, AffineError, type DocAccess } from '../affine/api.js';
import type { Bot } from '../affine/bot.js';
import { RootDoc } from '../affine/root-doc.js';
import { SyncConnection } from '../affine/sync.js';
import { decodeDoc, readBoards, withLinkNames } from '../board/read.js';
import type { OnBehalf } from '../cards/behalf.js';
import { type Loaded, ProtectedGuard } from '../cards/guard.js';
import { storedColumns } from '../cards/protected.js';
import type { Config } from '../config.js';
import { type Database, ensureWorkspace } from '../db/index.js';
import { errorInfo, type Logger } from '../log.js';
import { readersOf, type TrackerStore } from '../tracker/store.js';
import { EditorLog } from './editors.js';

/** Docs AFFiNE uses itself: tags, folders, favourites. They hold no boards. */
const isInternal = (docId: string) => /^(db|userdata)\$/.test(docId);

/** Reads a little further back, in case two changes were stored out of order. */
const OVERLAP_MS = 5_000;
const FAILED_DOC_RETRY_MS = 60_000;
/** A change can be readable a moment before AFFiNE announces who made it. */
const EDITOR_WAIT_MS = 1_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type WatcherConfig = Pick<
  Config,
  | 'AFFINE_URL'
  | 'AFFINE_CLIENT_VERSION'
  | 'SYNC_DEBOUNCE_MS'
  | 'SYNC_BOARD_INTERVAL_MS'
  | 'SYNC_OTHER_DOC_INTERVAL_MS'
  | 'SYNC_CATCHUP_MS'
>;

export interface WatcherDeps {
  behalf?: OnBehalf;
  config: WatcherConfig;
  api: AffineApi;
  bot: Bot;
  db: Database;
  store: TrackerStore;
  access: Pick<AccessService, 'people'>;
  log: Logger;
}

/**
 * Follows the boards of one workspace over an open connection.
 *
 * AFFiNE announces every change in the workspace without saying where. After a
 * short pause the watcher asks which docs changed and loads only those. A full
 * comparison runs after connecting, when docs or access changed, and at regular
 * intervals, so a lost event is made up for.
 */
class WorkspaceWatcher {
  private readonly clocks = new Map<string, number>();
  private readonly boards = new Set<string>();
  private readonly loadedAt = new Map<string, number>();
  private readonly waiting = new Set<string>();
  private root?: RootDoc;
  private rootClock = -1;
  private newest = 0;
  private fullRequested = true;
  private timer?: NodeJS.Timeout;
  private timerAt = Infinity;
  private running?: Promise<void>;
  private closed = false;
  private readonly editors = new EditorLog();
  private verified: Promise<void> = Promise.resolve();
  private readonly guard: ProtectedGuard;

  constructor(
    readonly workspaceId: string,
    private readonly botId: string,
    private readonly sync: SyncConnection,
    private readonly deps: WatcherDeps,
    private readonly onBroken: (error: unknown) => void
  ) {
    const { db, access, bot, log } = deps;
    this.guard = new ProtectedGuard({
      db,
      access,
      log,
      members: (id, fresh) => {
        if (fresh) bot.forgetMembers(id);
        return bot.members(id);
      },
    });
  }

  docChanged(storageId: string, at: number, editor?: string) {
    this.editors.add(storageId, at, editor);
  }

  /**
   * AFFiNE now checks again who may see the open docs, and announces nothing for
   * a moment. This is no rare case: it happens some seconds after every edit,
   * when AFFiNE saves the list of docs.
   */
  accessChanged() {
    const newest = this.editors.newest();
    this.verified = this.verified.then(() => this.verifyEditors(newest));
  }

  private async verifyEditors(newest: Map<string, number | undefined>) {
    let clocks = new Map<string, number>();
    try {
      for (const storageId of newest.keys())
        await this.sync.join(this.workspaceId, storageId);
      const known = [...newest.values()].filter(at => at !== undefined);
      if (known.length) {
        clocks = await this.sync.clocks(
          this.workspaceId,
          Math.min(...known) - OVERLAP_MS
        );
      }
    } catch {
      // No clocks: nobody is named. The full run that follows sorts it out.
    }
    for (const [storageId, at] of newest)
      this.editors.verify(storageId, at, clocks.get(storageId));
  }

  async start() {
    const { db } = this.deps;
    await ensureWorkspace(db, this.workspaceId);
    const { rows } = await db.query(
      "SELECT doc_id, clock, is_board FROM docs WHERE workspace_id = $1 AND state IN ('active', 'trashed')",
      [this.workspaceId]
    );
    for (const row of rows) {
      this.clocks.set(row.doc_id, row.clock);
      if (row.is_board) this.boards.add(row.doc_id);
    }
    await this.sync.join(this.workspaceId);
    this.schedule(0);
  }

  request(full: boolean) {
    this.fullRequested ||= full;
    this.schedule(this.deps.config.SYNC_DEBOUNCE_MS);
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number) {
    const at = Date.now() + delay;
    if (this.closed || at >= this.timerAt) return;
    clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => {
      if (this.running) {
        this.timerAt = Infinity;
        void this.running.then(() => this.schedule(0));
        return;
      }
      this.timerAt = Infinity;
      this.running = this.run()
        .catch(this.onBroken)
        .finally(() => (this.running = undefined));
    }, delay);
  }

  private async run() {
    const { config, db, store, log } = this.deps;
    const full = this.fullRequested;
    this.fullRequested = false;
    await this.openBoards();
    // The watcher is replaced after an error, so nothing needs to be put back.
    const clocks = await this.sync.clocks(
      this.workspaceId,
      full ? undefined : this.newest - OVERLAP_MS
    );
    for (const clock of clocks.values())
      this.newest = Math.max(this.newest, clock);

    const rootClock = clocks.get(this.workspaceId);
    if (!this.root && rootClock === undefined) {
      // A new workspace that no app has opened yet. An event follows.
      this.fullRequested = true;
      return;
    }
    if (
      !this.root ||
      (rootClock !== undefined && rootClock !== this.rootClock)
    ) {
      const before = this.root;
      this.root = new RootDoc(
        (await this.sync.load(this.workspaceId, this.workspaceId)).update
      );
      this.rootClock = rootClock ?? this.rootClock;
      // Names and the trash are kept in the root doc, not in the doc itself.
      for (const [docId, page] of this.root.pages) {
        const old = before?.pages.get(docId);
        if (
          this.boards.has(docId) &&
          (!old || old.trashed !== page.trashed || old.title !== page.title)
        ) {
          this.waiting.add(docId);
        }
      }
    }
    for (const [storageId, clock] of clocks) {
      if (storageId === this.workspaceId || isInternal(storageId)) continue;
      const docId = this.root.pageId(storageId);
      if (this.clocks.get(docId) !== clock) this.waiting.add(docId);
      // Opened before the clocks were read, and nothing happened since.
      else this.editors.settled(storageId, clock);
    }
    const { rows: again } = await db.query(
      "SELECT doc_id FROM docs WHERE workspace_id = $1 AND read_again AND state = 'active'",
      [this.workspaceId]
    );
    for (const { doc_id } of again) this.waiting.add(doc_id);
    if (full) await this.compareInventory(clocks);
    await store.settleDeletedDocs(this.workspaceId, [
      ...this.root.pages.keys(),
    ]);

    let next = Infinity;
    // A copy: failed docs are put back into the set while this runs.
    for (const docId of Array.from(this.waiting)) {
      if (this.closed) return;
      // Boards are followed closely. Other docs are only checked now and then,
      // in case somebody adds a board, so that writing text costs little.
      const interval = this.boards.has(docId)
        ? config.SYNC_BOARD_INTERVAL_MS
        : config.SYNC_OTHER_DOC_INTERVAL_MS;
      const due = (this.loadedAt.get(docId) ?? -Infinity) + interval;
      if (due > Date.now()) {
        next = Math.min(next, due);
        continue;
      }
      this.waiting.delete(docId);
      try {
        await this.observe(docId);
      } catch (error) {
        if (error instanceof AffineError) throw error;
        // One doc that cannot be handled must not stop all the others.
        log.error(
          { ...errorInfo(error), workspaceId: this.workspaceId, docId },
          'doc skipped'
        );
        this.waiting.add(docId);
        this.loadedAt.set(docId, Date.now() + FAILED_DOC_RETRY_MS - interval);
        next = Math.min(next, Date.now() + FAILED_DOC_RETRY_MS);
      }
    }
    await db.query(
      `UPDATE workspaces SET last_synced_at = now(),
         tracked_since = coalesce(tracked_since, now()) WHERE workspace_id = $1`,
      [this.workspaceId]
    );
    if (next !== Infinity) this.schedule(Math.max(0, next - Date.now()));
  }

  /** Boards stay open, so that AFFiNE tells who changes them. */
  private async openBoards() {
    for (const docId of this.boards) {
      const storageId = this.root?.storageId(docId) ?? docId;
      if (this.editors.isOpen(storageId)) continue;
      try {
        await this.sync.join(this.workspaceId, storageId);
        this.editors.opened(storageId);
      } catch (error) {
        // The full comparison finds out what happened to it.
        if (!(error instanceof AffineError) || !error.denied) throw error;
      }
    }
  }

  /** Finds docs that are gone and refreshes who may read the boards. */
  private async compareInventory(clocks: Map<string, number>) {
    const { store, api, bot } = this.deps;
    const root = this.root!;
    const readable = new Set([...clocks.keys()].map(id => root.pageId(id)));
    for (const docId of Array.from(this.clocks.keys())) {
      if (readable.has(docId)) {
        if (this.boards.has(docId) && !this.waiting.has(docId)) {
          const access = await this.access(docId, call =>
            bot.run(auth => api.docAccess(auth, this.workspaceId, call))
          );
          if (access) await store.updateAccess(this.workspaceId, docId, access);
        }
        continue;
      }
      // Still in the list of docs: only the bot's access is gone.
      const state = root.pages.has(docId) ? 'hidden' : 'deleted';
      await store.docUnavailable(this.workspaceId, docId, state);
      this.clocks.delete(docId);
      this.boards.delete(docId);
      this.editors.close(root.storageId(docId));
      this.waiting.delete(docId);
    }
  }

  /** `undefined` when access changed in this moment; a full run follows. */
  private async access(
    docId: string,
    get: (docId: string) => Promise<DocAccess>
  ) {
    try {
      return await get(docId);
    } catch (error) {
      if (!(error instanceof AffineError) || !error.denied) throw error;
      this.request(true);
      return undefined;
    }
  }

  private async observe(docId: string) {
    const { store, api, bot, db } = this.deps;
    const root = this.root!;
    const storageId = root.storageId(docId);
    const { rows } = await db.query(
      'SELECT timezone FROM workspaces WHERE workspace_id = $1',
      [this.workspaceId]
    );
    const zone: string = rows[0]!.timezone;
    let state: Loaded;
    try {
      state = await this.read(storageId, zone);
      if (state.boards.length && !this.editors.isOpen(storageId)) {
        // New: open it first, then read, so that no change falls in between.
        await this.sync.join(this.workspaceId, storageId);
        this.editors.opened(storageId);
        state.doc.destroy();
        state = await this.read(storageId, zone);
      }
      if (state.boards.length && !root.pages.get(docId)?.trashed) {
        state = await this.guard.check(
          this.workspaceId,
          docId,
          zone,
          state,
          () => this.read(storageId, zone),
          async update => {
            const at = await this.sync.update(
              this.workspaceId,
              storageId,
              update
            );
            // AFFiNE does not announce our own changes to us.
            this.editors.add(storageId, at, this.botId);
          },
          doc => readBoards(doc, zone)
        );
      }
    } catch (error) {
      if (!(error instanceof AffineError) || !error.denied) throw error;
      this.request(true);
      return;
    }
    this.loadedAt.set(docId, Date.now());
    const { boards, clock, editorIds } = state;
    state.doc.destroy();
    const page = root.pages.get(docId);
    const getAccess = (id: string) =>
      this.access(id, target =>
        bot.run(auth => api.docAccess(auth, this.workspaceId, target))
      );
    let access: DocAccess | undefined;
    if (boards.length || this.boards.has(docId)) {
      access = await getAccess(docId);
      if (!access) return;
    }
    // Names of linked docs are only shown when every member can open them.
    const names = new Map<string, string>();
    const linked = new Set(
      boards.flatMap(({ cards }) => cards.flatMap(card => card.linkedDocIds))
    );
    for (const id of linked) {
      const title = root.pages.get(id)?.title;
      if (!title) continue;
      const linkedAccess = await api
        .docAccess(await bot.auth(), this.workspaceId, id)
        .catch((error: unknown) => {
          if (error instanceof AffineError && error.denied) return undefined;
          throw error;
        });
      if (linkedAccess && readersOf(linkedAccess).openToAll)
        names.set(id, title);
    }
    await store.record(this.workspaceId, {
      docId,
      storageId: root.storageId(docId),
      title: page?.title ?? '',
      trashed: page?.trashed ?? false,
      createdAt: page?.createdAt ?? null,
      clock,
      access,
      editorIds,
      boards: boards.map(board => ({
        id: board.id,
        title: board.title,
        statuses: board.statusColumn.options.map(({ name }) => name),
        assigneeNames: board.assigneeNames,
        columns: storedColumns(board),
      })),
      cards: boards.flatMap(({ cards }) =>
        cards.map(card => ({
          ...card,
          title: withLinkNames(card, id => names.get(id)),
        }))
      ),
    });
    this.clocks.set(docId, clock);
    this.editors.settled(storageId, clock);
    if (boards.length) this.boards.add(docId);
  }

  private async read(storageId: string, zone: string): Promise<Loaded> {
    const open = this.editors.isOpen(storageId);
    const { update, clock } = await this.sync.load(
      this.workspaceId,
      storageId,
      open
    );
    await this.verified;
    for (
      let waited = 0;
      this.editors.isBehind(storageId, clock) && waited < EDITOR_WAIT_MS;
      waited += 50
    ) {
      await pause(50);
    }
    const doc = decodeDoc(update);
    return {
      doc,
      boards: readBoards(doc, zone),
      clock,
      editorIds: this.editors
        .until(storageId, clock, (editor, at) =>
          editor === this.botId
            ? (this.deps.behalf?.who(storageId, at) ?? editor)
            : editor
        )
        .filter(id => id !== this.botId),
    };
  }
}

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** A connection that worked for this long starts over with short waits. */
const STABLE_MS = 5_000;

/** Keeps one connection for the bot and a watcher per workspace on it. */
export class Watcher {
  private stopped = new AbortController();
  private loop?: Promise<void>;
  private current = new Map<string, WorkspaceWatcher>();
  connected = false;
  private connectedAt = Infinity;

  constructor(
    private readonly deps: WatcherDeps,
    private readonly workspaceIds: string[]
  ) {}

  start() {
    this.stopped = new AbortController();
    this.loop = this.run(this.stopped.signal);
  }

  async stop() {
    this.stopped.abort();
    await this.loop;
  }

  /** Looks at a workspace soon, for example after a change made here. */
  request(workspaceId: string) {
    this.current.get(workspaceId)?.request(false);
  }

  private async run(signal: AbortSignal) {
    let delay = RETRY_MIN_MS;
    while (!signal.aborted) {
      this.connectedAt = Infinity;
      try {
        await this.session(signal);
      } catch (error) {
        this.deps.log.warn(errorInfo(error), 'connection to AFFiNE lost');
        if (error instanceof AffineError && error.signedOut)
          this.deps.bot.forgetSession();
      }
      if (signal.aborted) return;
      if (Date.now() - this.connectedAt > STABLE_MS) delay = RETRY_MIN_MS;
      // Spread out, so that many clients do not return at the same moment.
      await sleep(delay * (0.5 + Math.random() / 2), undefined, {
        signal,
      }).catch(() => {});
      delay = Math.min(delay * 2, RETRY_MAX_MS);
    }
  }

  /** Runs until the connection breaks or the service stops. */
  private async session(signal: AbortSignal) {
    const { config, bot, api, log } = this.deps;
    const joined = await bot.run(auth => api.joinedWorkspaces(auth));
    const served = this.workspaceIds.includes('*')
      ? joined
      : this.workspaceIds.filter(id => joined.includes(id));
    for (const id of this.workspaceIds) {
      if (id !== '*' && !joined.includes(id)) {
        log.warn(
          { workspaceId: id },
          'the bot account is not a member of this workspace'
        );
      }
    }
    const sync = await SyncConnection.open(
      config.AFFINE_URL,
      config.AFFINE_CLIENT_VERSION,
      await bot.auth()
    );
    let end!: (error?: unknown) => void;
    const ended = new Promise<unknown>(resolve => (end = resolve));
    const onAbort = () => end();
    signal.addEventListener('abort', onAbort);
    sync.onClose(reason => end(new Error(`disconnected: ${reason}`)));
    sync.onInvalidation(({ workspaceId, inventoryChanged }) => {
      const watcher = this.current.get(workspaceId);
      if (inventoryChanged) watcher?.accessChanged();
      watcher?.request(inventoryChanged);
    });
    sync.onDocChange(({ workspaceId, docId, at, editor }) =>
      this.current.get(workspaceId)?.docChanged(docId, at, editor)
    );
    const catchUp = setInterval(() => {
      for (const watcher of this.current.values()) watcher.request(true);
      // Also notices that the bot was invited to, or removed from, a workspace.
      void bot
        .run(auth => api.joinedWorkspaces(auth))
        .then(now => {
          const wanted = this.workspaceIds.includes('*')
            ? now
            : this.workspaceIds.filter(id => now.includes(id));
          if (
            wanted.length !== served.length ||
            wanted.some(id => !served.includes(id))
          ) {
            end(new Error('the workspaces of the bot changed'));
          }
        })
        .catch(end);
    }, config.SYNC_CATCHUP_MS);
    try {
      const botId = served[0]
        ? (await bot.run(auth => api.identify(auth, served[0]!))).user.id
        : '';
      for (const id of served) {
        const watcher = new WorkspaceWatcher(id, botId, sync, this.deps, end);
        // Known before it starts: it must not miss a change.
        this.current.set(id, watcher);
        await watcher.start();
      }
      this.connected = true;
      this.connectedAt = Date.now();
      log.info({ workspaces: served.length }, 'watching boards');
      const error = await ended;
      if (error) throw error;
    } finally {
      this.connected = false;
      clearInterval(catchUp);
      signal.removeEventListener('abort', onAbort);
      sync.close();
      const watchers = [...this.current.values()];
      this.current.clear();
      await Promise.all(watchers.map(watcher => watcher.close()));
    }
  }
}
