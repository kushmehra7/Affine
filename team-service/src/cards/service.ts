import type { AccessService } from '../access/service.js';
import { audit } from '../access/service.js';
import {
  type AffineApi,
  type AffineAuth,
  AffineError,
  type Member,
  type WorkspaceRole,
} from '../affine/api.js';
import { SyncConnection } from '../affine/sync.js';
import type { NameResolver } from '../assignees/names.js';
import type { AssigneeNames } from '../assignees/service.js';
import type { Board, Card } from '../board/read.js';
import { decodeDoc } from '../board/read.js';
import { findCard, setValue } from '../board/write.js';
import type { Config } from '../config.js';
import type { Database, Queryable, Row } from '../db/index.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import type { FieldChange } from './changes.js';
import {
  type Accepted,
  decidersOf,
  formatDate,
  isProtectable,
  isProtected,
  normalValue,
  type ProtectedSettings,
  sameValue,
  type StoredColumn,
  storedColumns,
  valueProblem,
  valueText,
} from './protected.js';
import {
  dropNotes,
  fileRequest,
  protectedSettings,
  queueNote,
} from './store.js';

/** The person behind a request, with their own AFFiNE session. */
export interface Person {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  auth: AffineAuth;
  members: () => Promise<Member[]>;
  /** Storage ids of the docs AFFiNE lets them read. */
  readable: () => Promise<Set<string>>;
  /** Told about every change that is written for them. */
  wrote?: (storageId: string, at: number) => void;
}

export type Item =
  | {
      type: 'comment';
      id: string;
      at: string;
      authorId: string;
      body: string | null;
      mentions: string[];
      editedAt: string | null;
      deletedAt: string | null;
      canEdit: boolean;
      canDelete: boolean;
    }
  | {
      type: 'change';
      id: string;
      at: string;
      actorIds: string[];
      kind: string;
      changes: { field: string; from: string | null; to: string | null }[];
    }
  | {
      type: 'request';
      id: string;
      at: string;
      actorId: string;
      event: 'requested' | 'approved' | 'rejected' | 'cancelled';
      field: string;
      from: string | null;
      to: string | null;
      reason: string | null;
    };

export interface ChangeRequest {
  id: string;
  docId: string;
  cardId: string;
  boardId: string;
  cardTitle: string;
  columnId: string;
  field: string;
  from: string | null;
  to: string | null;
  requestedBy: string;
  requestedAt: string;
  reason: string | null;
  state: 'pending' | 'approved' | 'rejected' | 'cancelled';
  deciderIds: string[];
  canDecide: boolean;
  canCancel: boolean;
}

const PAGE = 50;
const NO_CARD = 'This task does not exist, or you may not open it.';
const iso = (value: Date | null) => value?.toISOString() ?? null;

interface Open {
  board: Board;
  card: Card;
  zone: string;
  /** Sends a change as the person. */
  write: (column: StoredColumn, value: unknown) => Promise<void>;
}

export interface CardServiceDeps {
  config: Pick<Config, 'AFFINE_URL' | 'AFFINE_CLIENT_VERSION'>;
  db: Database;
  api: AffineApi;
  access: AccessService;
  names: AssigneeNames;
  onChanged: (workspaceId: string) => void;
}

/** Comments, history and change requests of cards. */
export class CardService {
  constructor(private readonly deps: CardServiceDeps) {}

  // Reading rights ------------------------------------------------------------

  private async storageId(workspaceId: string, docId: string) {
    const { rows } = await this.deps.db.query(
      'SELECT storage_id FROM docs WHERE workspace_id = $1 AND doc_id = $2',
      [workspaceId, docId]
    );
    return (rows[0]?.storage_id as string | undefined) ?? docId;
  }

  private async mayRead(person: Person, docId: string) {
    const { workspaceId } = person;
    const storageId = await this.storageId(workspaceId, docId);
    // The workspace's list of docs is stored as a doc too.
    if (storageId === workspaceId) return false;
    if ((await person.readable()).has(storageId)) return true;
    // The list may be some seconds old. Ask about this doc: it may be new.
    try {
      const { read } = await this.deps.api.docPermissions(
        person.auth,
        workspaceId,
        docId
      );
      if (!read) return false;
    } catch (error) {
      if (error instanceof AffineError && error.denied) return false;
      throw error;
    }
    // AFFiNE also answers for ids that no doc has.
    return this.exists(person, storageId);
  }

  private async exists(person: Person, storageId: string) {
    const { config } = this.deps;
    const sync = await SyncConnection.open(
      config.AFFINE_URL,
      config.AFFINE_CLIENT_VERSION,
      person.auth
    );
    try {
      await sync.join(person.workspaceId);
      return (await sync.clocks(person.workspaceId)).has(storageId);
    } finally {
      sync.close();
    }
  }

  private async needRead(person: Person, docId: string) {
    if (!(await this.mayRead(person, docId))) throw notFound(NO_CARD);
  }

  private async mayComment(person: Person, docId: string) {
    const { access, api } = this.deps;
    const { workspaceId, auth } = person;
    if (!(await access.can(workspaceId, person, 'cards.comment'))) return false;
    try {
      return (await api.docPermissions(auth, workspaceId, docId)).comment;
    } catch (error) {
      if (error instanceof AffineError && error.denied) return false;
      throw error;
    }
  }

  private async needComment(person: Person, docId: string) {
    await this.needRead(person, docId);
    if (!(await this.mayComment(person, docId)))
      throw forbidden('You may not comment on this board.');
  }

  private admins(workspaceId: string) {
    return this.deps.access.people(workspaceId, 'service_admins');
  }

  private async zone(workspaceId: string): Promise<string> {
    const { rows } = await this.deps.db.query(
      'SELECT timezone FROM workspaces WHERE workspace_id = $1',
      [workspaceId]
    );
    return rows[0]?.timezone ?? 'Asia/Kolkata';
  }

  // The live card -------------------------------------------------------------

  /** Opens the board as the person. AFFiNE checks every step. */
  private async withCard<T>(
    person: Person,
    docId: string,
    cardId: string,
    run: (open: Open) => Promise<T>
  ): Promise<T> {
    const { config } = this.deps;
    const { workspaceId } = person;
    const storageId = await this.storageId(workspaceId, docId);
    if (storageId === workspaceId) throw notFound(NO_CARD);
    const zone = await this.zone(workspaceId);
    const sync = await SyncConnection.open(
      config.AFFINE_URL,
      config.AFFINE_CLIENT_VERSION,
      person.auth
    );
    try {
      await sync.join(workspaceId);
      const { update } = await sync
        .load(workspaceId, storageId)
        .catch((error: unknown) => {
          if (error instanceof AffineError && error.denied)
            throw notFound(NO_CARD);
          throw error;
        });
      const doc = decodeDoc(update);
      const { board, card } = findCard(doc, cardId, zone);
      return await run({
        board,
        card,
        zone,
        write: async (column, value) => {
          const change = setValue(doc, board, cardId, column, value);
          try {
            const at = await sync.update(workspaceId, storageId, change);
            person.wrote?.(storageId, at);
          } catch (error) {
            if (error instanceof AffineError && error.denied)
              throw forbidden('You may read this board but not change it.');
            throw error;
          }
        },
      });
    } finally {
      sync.close();
    }
  }

  /** From the database, or from the board when the card is brand-new. */
  private async cardInfo(person: Person, docId: string, cardId: string) {
    const { rows } = await this.deps.db.query(
      'SELECT * FROM cards WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3',
      [person.workspaceId, docId, cardId]
    );
    const row = rows[0];
    if (row && !row.deleted_at) {
      return {
        title: row.title as string,
        creatorId: row.created_by as string | null,
        assigneeIds: row.assignee_ids as string[],
      };
    }
    return this.withCard(person, docId, cardId, async ({ card }) => ({
      title: card.title,
      creatorId: (row?.created_by as string | null) ?? card.createdBy,
      assigneeIds: card.assigneeIds,
    }));
  }

  // Activity ------------------------------------------------------------------

  async activity(
    person: Person,
    docId: string,
    cardId: string,
    before?: string
  ) {
    const { db, names } = this.deps;
    const { workspaceId } = person;
    await this.needRead(person, docId);
    const [members, admins, zone, canComment] = await Promise.all([
      person.members(),
      this.admins(workspaceId),
      this.zone(workspaceId),
      this.mayComment(person, docId),
    ]);
    const resolver = await names.resolver(workspaceId, members);
    const ref = [workspaceId, docId, cardId];
    const after = before === undefined ? null : parseCursor(before);
    const { rows } = await db.query(
      `WITH found AS (
         SELECT (extract(epoch FROM created_at) * 1000000)::bigint AS at, 3 AS rank, id::text AS id
           FROM card_comments WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3
         UNION ALL
         SELECT (extract(epoch FROM at) * 1000000)::bigint, 1, lpad(id::text, 20, '0')
           FROM card_events WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3
         UNION ALL
         SELECT (extract(epoch FROM requested_at) * 1000000)::bigint, 0, id::text
           FROM change_requests WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3
         UNION ALL
         SELECT (extract(epoch FROM decided_at) * 1000000)::bigint, 2, id::text
           FROM change_requests WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3
             AND decided_at IS NOT NULL
       )
       SELECT * FROM found
       WHERE $4::bigint IS NULL OR (at, rank, id) < ($4::bigint, $5::int, $6::text)
       ORDER BY at DESC, rank DESC, id DESC LIMIT ${PAGE + 1}`,
      [...ref, after?.at ?? null, after?.rank ?? 0, after?.id ?? '']
    );
    const page = rows.slice(0, PAGE);
    const ids = (ranks: number[]) =>
      page.filter(({ rank }) => ranks.includes(rank)).map(({ id }) => id);
    const [comments, events, requests, pending, card] = await Promise.all([
      byId(db, 'SELECT * FROM card_comments WHERE id = ANY($1)', ids([3])),
      byId(
        db,
        `SELECT e.*, lpad(e.id::text, 20, '0') AS id, (
           SELECT p.snapshot FROM card_events p
           WHERE p.workspace_id = e.workspace_id AND p.doc_id = e.doc_id
             AND p.card_id = e.card_id AND p.id < e.id
           ORDER BY p.id DESC LIMIT 1) AS previous
         FROM card_events e WHERE e.id = ANY($1)`,
        ids([1]).map(Number)
      ),
      byId(db, 'SELECT * FROM change_requests WHERE id = ANY($1)', ids([0, 2])),
      this.requestRows(
        "r.workspace_id = $1 AND r.doc_id = $2 AND r.card_id = $3 AND r.state = 'pending'",
        ref
      ),
      db.query(
        'SELECT created_by FROM cards WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3',
        ref
      ),
    ]);
    const isAdmin = person.role === 'Owner' || admins.includes(person.userId);
    const items = page.map(({ at, rank, id }): Item => {
      if (rank === 3)
        return this.commentItem(comments.get(id)!, person, canComment, isAdmin);
      if (rank === 1)
        return changeItem(events.get(id)!, zone, resolver, members);
      const row = requests.get(id)!;
      const filed = rank === 0;
      return {
        type: 'request',
        id: `${id}${filed ? '' : ':decided'}`,
        at: new Date(at / 1000).toISOString(),
        actorId: filed ? row.requested_by : row.decided_by,
        event: filed ? 'requested' : row.state,
        field: row.field,
        from: row.from_text,
        to: row.to_text,
        reason: filed ? row.reason : row.decision_reason,
      };
    });
    const shown = pending.map(row =>
      this.request(row, person, members, admins, zone)
    );
    const creatorId: string | null = card.rows[0]?.created_by ?? null;
    const last = page.at(-1);
    return {
      creatorId,
      canComment,
      people: people(members, [
        creatorId,
        ...items.flatMap(item =>
          item.type === 'comment'
            ? [item.authorId, ...item.mentions]
            : item.type === 'change'
              ? item.actorIds
              : [item.actorId]
        ),
        ...shown.flatMap(({ requestedBy, deciderIds }) => [
          requestedBy,
          ...deciderIds,
        ]),
      ]),
      requests: shown,
      items,
      next:
        rows.length > PAGE && last
          ? Buffer.from(JSON.stringify([last.at, last.rank, last.id])).toString(
              'base64url'
            )
          : null,
    };
  }

  // Comments ------------------------------------------------------------------

  private commentItem(
    row: Row,
    { userId }: Person,
    canComment: boolean,
    isAdmin: boolean
  ): Item {
    const own = row.author_id === userId;
    const deleted = row.deleted_at !== null;
    return {
      type: 'comment',
      id: row.id,
      at: row.created_at.toISOString(),
      authorId: row.author_id,
      body: deleted ? null : row.body,
      mentions: deleted ? [] : row.mentions,
      editedAt: iso(row.edited_at),
      deletedAt: iso(row.deleted_at),
      canEdit: !deleted && own && canComment,
      canDelete: !deleted && (own || isAdmin),
    };
  }

  private async mentions(person: Person, ids: string[] = []) {
    const members = await person.members();
    if (ids.some(id => !members.some(member => member.id === id)))
      throw badRequest('Only members of this workspace can be mentioned.');
    return [...new Set(ids)];
  }

  async addComment(
    person: Person,
    docId: string,
    cardId: string,
    body: string,
    mentioned?: string[]
  ) {
    const { db, access } = this.deps;
    const { workspaceId, userId } = person;
    await this.needComment(person, docId);
    const mentions = await this.mentions(person, mentioned);
    const card = await this.cardInfo(person, docId, cardId);
    const isAdmin = await access.isServiceAdmin(workspaceId, person);
    return db.transaction(async tx => {
      const { rows } = await tx.query(
        `INSERT INTO card_comments (workspace_id, doc_id, card_id, author_id, body, mentions)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [workspaceId, docId, cardId, userId, body, mentions]
      );
      const { rows: earlier } = await tx.query(
        `SELECT DISTINCT author_id FROM card_comments
         WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3 AND deleted_at IS NULL`,
        [workspaceId, docId, cardId]
      );
      const comment = rows[0]!;
      await queueNote(
        tx,
        { workspaceId, docId, cardId },
        'comment',
        [
          ...card.assigneeIds,
          ...(card.creatorId ? [card.creatorId] : []),
          ...earlier.map(row => row.author_id as string),
          ...mentions,
        ],
        { id: comment.id, actorId: userId, title: card.title, text: body }
      );
      return this.commentItem(comment, person, true, isAdmin);
    });
  }

  private async comment(tx: Queryable, person: Person, id: string) {
    const { rows } = await tx.query(
      'SELECT * FROM card_comments WHERE workspace_id = $1 AND id = $2 FOR UPDATE',
      [person.workspaceId, id]
    );
    if (!rows[0]) throw notFound('There is no such comment.');
    return rows[0];
  }

  /** The doc of a comment, when the person may read it. */
  private async commentDoc(person: Person, id: string): Promise<string> {
    const { rows } = await this.deps.db.query(
      'SELECT doc_id FROM card_comments WHERE workspace_id = $1 AND id = $2',
      [person.workspaceId, id]
    );
    if (!rows[0] || !(await this.mayRead(person, rows[0].doc_id)))
      throw notFound('There is no such comment.');
    return rows[0].doc_id;
  }

  async editComment(
    person: Person,
    id: string,
    body: string,
    mentioned?: string[]
  ) {
    const { db, access } = this.deps;
    const docId = await this.commentDoc(person, id);
    await this.needComment(person, docId);
    const mentions = mentioned && (await this.mentions(person, mentioned));
    const isAdmin = await access.isServiceAdmin(person.workspaceId, person);
    return db.transaction(async tx => {
      const old = await this.comment(tx, person, id);
      if (old.author_id !== person.userId)
        throw forbidden('Only the author may change a comment.');
      if (old.deleted_at) throw notFound('This comment was deleted.');
      await tx.query(
        'INSERT INTO card_comment_versions (comment_id, body, mentions) VALUES ($1, $2, $3)',
        [id, old.body, old.mentions]
      );
      const { rows } = await tx.query(
        `UPDATE card_comments SET body = $2, mentions = $3, edited_at = now()
         WHERE id = $1 RETURNING *`,
        [id, body, mentions ?? old.mentions]
      );
      // Messages that did not go out yet say what the comment says now.
      await tx.query(
        `UPDATE outbox SET note = jsonb_set(note, '{text}', to_jsonb($3::text))
         WHERE workspace_id = $1 AND state = 'pending' AND note->>'id' = $2`,
        [person.workspaceId, id, body]
      );
      return this.commentItem(rows[0]!, person, true, isAdmin);
    });
  }

  async deleteComment(person: Person, id: string) {
    const { db, access } = this.deps;
    await this.commentDoc(person, id);
    const isAdmin = await access.isServiceAdmin(person.workspaceId, person);
    return db.transaction(async tx => {
      const old = await this.comment(tx, person, id);
      if (old.author_id !== person.userId && !isAdmin)
        throw forbidden('Only the author and service admins may delete this.');
      if (old.deleted_at) return this.commentItem(old, person, false, isAdmin);
      const { rows } = await tx.query(
        'UPDATE card_comments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 RETURNING *',
        [id, person.userId]
      );
      await dropNotes(tx, person.workspaceId, id);
      await audit(tx, person.workspaceId, person.userId, 'comments.delete', {
        commentId: id,
      });
      return this.commentItem(rows[0]!, person, false, isAdmin);
    });
  }

  // Done ----------------------------------------------------------------------

  /** Moves a card to the first column that counts as done. */
  async markDone(person: Person, docId: string, cardId: string) {
    const { workspaceId } = person;
    await this.needRead(person, docId);
    const { rows } = await this.deps.db.query(
      'SELECT done_statuses FROM workspaces WHERE workspace_id = $1',
      [workspaceId]
    );
    const key = (name: string) => name.trim().toLowerCase();
    const done = new Set<string>((rows[0]?.done_statuses ?? []).map(key));
    const result = await this.withCard(
      person,
      docId,
      cardId,
      async ({ board, card, write }) => {
        const { title, status } = card;
        if (status !== null && done.has(key(status)))
          return { title, status, changed: false };
        const option = board.statusColumn.options.find(({ name }) =>
          done.has(key(name))
        );
        if (!option)
          throw badRequest('This board has no column for done tasks.');
        await write(board.statusColumn, option.id);
        return { title, status: option.name, changed: true };
      }
    );
    this.deps.onChanged(workspaceId);
    return result;
  }

  // Protected fields ----------------------------------------------------------

  async protectedFields(workspaceId: string) {
    const { db } = this.deps;
    const [settings, { rows }] = await Promise.all([
      protectedSettings(db, workspaceId),
      db.query(
        `SELECT b.columns FROM boards b JOIN docs d USING (workspace_id, doc_id)
         WHERE b.workspace_id = $1 AND d.state = 'active'`,
        [workspaceId]
      ),
    ]);
    const available = new Map<string, string>();
    for (const row of rows) {
      for (const column of row.columns as StoredColumn[]) {
        const key = column.name.trim().toLowerCase();
        // The due date has its own switch.
        if (column.role === 'due') continue;
        if (key && isProtectable(column) && !available.has(key))
          available.set(key, column.name.trim());
      }
    }
    return {
      ...settings,
      available: [...available.values()].sort((a, b) => a.localeCompare(b)),
    };
  }

  async setProtectedFields(
    workspaceId: string,
    actorId: string,
    { dueDate, names }: ProtectedSettings
  ) {
    const unique = [
      ...new Map(names.map(name => [name.toLowerCase(), name])).values(),
    ];
    await this.deps.db.transaction(async tx => {
      await tx.query(
        `INSERT INTO workspaces (workspace_id, protect_due, protected_names) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id) DO UPDATE SET
           protect_due = excluded.protect_due, protected_names = excluded.protected_names`,
        [workspaceId, dueDate, unique]
      );
      // The values of newly protected fields have to be noted first.
      await tx.query(
        "UPDATE docs SET read_again = true WHERE workspace_id = $1 AND is_board AND state = 'active'",
        [workspaceId]
      );
      await audit(tx, workspaceId, actorId, 'protected_fields.set', {
        dueDate,
        names: unique,
      });
    });
    this.deps.onChanged(workspaceId);
    return this.protectedFields(workspaceId);
  }

  // Requests ------------------------------------------------------------------

  private async requestRows(where: string, values: unknown[]) {
    const { rows } = await this.deps.db.query(
      `SELECT r.*, c.created_by, c.title, c.protected_values, b.columns
       FROM change_requests r
       LEFT JOIN cards c USING (workspace_id, doc_id, card_id)
       LEFT JOIN boards b ON b.workspace_id = r.workspace_id AND b.doc_id = r.doc_id
         AND b.board_id = r.board_id
       WHERE ${where} ORDER BY r.requested_at DESC, r.id`,
      values
    );
    return rows;
  }

  private request(
    row: Row,
    person: Person,
    members: Member[],
    admins: string[],
    zone: string
  ): ChangeRequest {
    const deciderIds = decidersOf(row.created_by ?? null, members, admins);
    const pending = row.state === 'pending';
    const column = (row.columns as StoredColumn[] | null)?.find(
      ({ id }) => id === row.column_id
    );
    const now: Accepted | undefined = row.protected_values?.[row.column_id];
    return {
      id: row.id,
      docId: row.doc_id,
      cardId: row.card_id,
      boardId: row.board_id,
      cardTitle: row.title ?? '',
      columnId: row.column_id,
      field: row.field,
      from:
        pending && column && now
          ? valueText(column, now.value, zone, memberName(members))
          : row.from_text,
      to: row.to_text,
      requestedBy: row.requested_by,
      requestedAt: row.requested_at.toISOString(),
      reason: row.reason,
      state: row.state,
      deciderIds,
      canDecide: pending && deciderIds.includes(person.userId),
      canCancel: pending && row.requested_by === person.userId,
    };
  }

  private async oneRequest(person: Person, id: string) {
    const [rows, members, admins, zone] = await Promise.all([
      this.requestRows('r.workspace_id = $1 AND r.id = $2', [
        person.workspaceId,
        id,
      ]),
      person.members(),
      this.admins(person.workspaceId),
      this.zone(person.workspaceId),
    ]);
    if (!rows[0] || !(await this.mayRead(person, rows[0].doc_id)))
      throw notFound('There is no such request.');
    return {
      row: rows[0],
      request: this.request(rows[0], person, members, admins, zone),
    };
  }

  async requests(person: Person) {
    const [rows, members, admins, zone] = await Promise.all([
      this.requestRows("r.workspace_id = $1 AND r.state = 'pending'", [
        person.workspaceId,
      ]),
      person.members(),
      this.admins(person.workspaceId),
      this.zone(person.workspaceId),
    ]);
    const mine = rows
      .map(row => this.request(row, person, members, admins, zone))
      .filter(({ canDecide, canCancel }) => canDecide || canCancel);
    if (!mine.length) return { toDecide: [], own: [], people: [] };
    const allowed = new Map<string, boolean>();
    for (const docId of new Set(mine.map(({ docId }) => docId)))
      allowed.set(docId, await this.mayRead(person, docId));
    const visible = mine.filter(({ docId }) => allowed.get(docId));
    return {
      toDecide: visible.filter(({ canDecide }) => canDecide),
      own: visible.filter(({ canCancel }) => canCancel),
      people: people(
        [],
        visible.flatMap(({ requestedBy, deciderIds }) => [
          requestedBy,
          ...deciderIds,
        ])
      ).map(({ id }) => ({ id, name: memberName(members)(id) })),
    };
  }

  async requestsToDecide(person: Person) {
    const { rows } = await this.deps.db.query(
      "SELECT 1 FROM change_requests WHERE workspace_id = $1 AND state = 'pending' LIMIT 1",
      [person.workspaceId]
    );
    return rows.length ? (await this.requests(person)).toDecide.length : 0;
  }

  settings(workspaceId: string) {
    return protectedSettings(this.deps.db, workspaceId);
  }

  /** Who may change protected values of this card. */
  async deciders(person: Person, docId: string, card: Card) {
    const { workspaceId } = person;
    const { rows } = await this.deps.db.query(
      'SELECT created_by FROM cards WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3',
      [workspaceId, docId, card.id]
    );
    return decidersOf(
      (rows[0]?.created_by as string | null) ?? card.createdBy,
      await person.members(),
      await this.admins(workspaceId)
    );
  }

  /** Files a request without checks. For values that were checked before. */
  async file(
    person: Person,
    docId: string,
    { board, card, zone }: Pick<Open, 'board' | 'card' | 'zone'>,
    column: StoredColumn,
    value: unknown,
    reason: string | null,
    deciderIds: string[]
  ) {
    const nameOf = memberName(await person.members());
    const from = normalValue(card.cells[column.id]);
    const to = normalValue(value);
    const row = await fileRequest(this.deps.db, {
      workspaceId: person.workspaceId,
      docId,
      cardId: card.id,
      boardId: board.id,
      cardTitle: card.title,
      column,
      from,
      to,
      fromText: valueText(column, from, zone, nameOf),
      toText: valueText(column, to, zone, nameOf),
      requestedBy: person.userId,
      reason,
      deciderIds,
    });
    return row.id as string;
  }

  async addRequest(
    person: Person,
    docId: string,
    cardId: string,
    columnId: string,
    value: unknown,
    reason: string | null
  ) {
    const { api } = this.deps;
    const { workspaceId } = person;
    await this.needRead(person, docId);
    if (!(await api.docPermissions(person.auth, workspaceId, docId)).update)
      throw forbidden('You may read this board but not change it.');
    const id = await this.withCard(person, docId, cardId, async open => {
      const column = storedColumns(open.board).find(c => c.id === columnId);
      if (!column) throw badRequest('This board has no such column.');
      if (!isProtected(column, await this.settings(workspaceId)))
        throw badRequest(`${column.name} can be changed without a request.`);
      const members = await person.members();
      const problem = valueProblem(
        column,
        value,
        new Set(members.map(({ id }) => id))
      );
      if (problem) throw badRequest(problem);
      if (sameValue(open.card.cells[columnId], value))
        throw badRequest(`${column.name} already has this value.`);
      const deciderIds = await this.deciders(person, docId, open.card);
      if (deciderIds.includes(person.userId))
        throw badRequest('You may change this yourself.');
      return this.file(person, docId, open, column, value, reason, deciderIds);
    });
    // A new card may not be in the database yet, but its request is complete.
    return (await this.oneRequest(person, id)).request;
  }

  async decide(
    person: Person,
    id: string,
    approve: boolean,
    reason: string | null
  ) {
    const { db } = this.deps;
    const { workspaceId, userId } = person;
    const { row: seen, request } = await this.oneRequest(person, id);
    if (seen.state !== 'pending')
      throw badRequest('This request was already settled.');
    if (!request.deciderIds.includes(userId))
      throw forbidden('Only the creator of the card may decide this.');
    // Two answers at once: the second waits for the first, then sees it.
    await db.withLock(`change-request:${id}`, async () => {
      const { rows } = await db.query(
        'SELECT * FROM change_requests WHERE id = $1',
        [id]
      );
      const row = rows[0];
      if (row?.state !== 'pending')
        throw badRequest('This request was already settled.');
      if (approve || row.in_place) {
        await this.withCard(person, row.doc_id, row.card_id, async open => {
          const column = storedColumns(open.board).find(
            c => c.id === row.column_id
          );
          if (!column) {
            if (!approve) return;
            throw badRequest('The column of this request does not exist now.');
          }
          const current = open.card.cells[column.id];
          if (approve) {
            if (sameValue(current, row.to_value)) return;
            const problem = valueProblem(
              column,
              row.to_value,
              new Set((await person.members()).map(({ id }) => id))
            );
            if (problem) throw badRequest(problem);
            await open.write(column, row.to_value);
          } else if (
            sameValue(current, row.to_value) &&
            !valueProblem(
              column,
              row.from_value,
              new Set((await person.members()).map(({ id }) => id))
            )
          ) {
            await open.write(column, row.from_value);
          }
        });
      }
      await db.transaction(async tx => {
        const { rowCount } = await tx.query(
          `UPDATE change_requests SET state = $2, decided_by = $3, decided_at = clock_timestamp(),
             decision_reason = $4, from_text = coalesce($5, from_text)
           WHERE id = $1 AND state = 'pending'`,
          [id, approve ? 'approved' : 'rejected', userId, reason, request.from]
        );
        if (!rowCount) throw badRequest('This request was already settled.');
        await dropNotes(tx, workspaceId, id);
        await queueNote(
          tx,
          { workspaceId, docId: row.doc_id, cardId: row.card_id },
          'decision',
          [row.requested_by],
          {
            id,
            actorId: userId,
            title: request.cardTitle,
            text: reason,
            field: row.field,
            from: row.from_text,
            to: row.to_text,
            approved: approve,
          }
        );
        await audit(tx, workspaceId, userId, 'requests.decide', {
          requestId: id,
          approve,
        });
      });
    });
    this.deps.onChanged(workspaceId);
    return (await this.oneRequest(person, id)).request;
  }

  async cancel(person: Person, id: string) {
    const { db } = this.deps;
    const { row } = await this.oneRequest(person, id);
    if (row.requested_by !== person.userId)
      throw forbidden('Only the person who asked may take this back.');
    // Not while somebody approves it: the board would keep the new value.
    await db.withLock(`change-request:${id}`, async () => {
      await db.transaction(async tx => {
        const { rowCount } = await tx.query(
          `UPDATE change_requests SET state = 'cancelled', decided_by = $2, decided_at = clock_timestamp()
           WHERE id = $1 AND state = 'pending'`,
          [id, person.userId]
        );
        if (!rowCount) throw badRequest('This request was already settled.');
        await dropNotes(tx, person.workspaceId, id);
      });
    });
    return (await this.oneRequest(person, id)).request;
  }
}

const memberName = (members: Member[]) => (id: string) =>
  members.find(member => member.id === id)?.name ?? 'Former member';

function people(members: Member[], ids: (string | null)[]) {
  const known = new Map(members.map(({ id, name }) => [id, name]));
  for (const id of ids)
    if (id && !known.has(id)) known.set(id, 'Former member');
  return [...known].map(([id, name]) => ({ id, name }));
}

async function byId(db: Queryable, sql: string, ids: unknown[]) {
  if (!ids.length) return new Map<string, Row>();
  const { rows } = await db.query(sql, [ids]);
  return new Map(rows.map(row => [row.id as string, row]));
}

function parseCursor(value: string) {
  try {
    const [at, rank, id] = JSON.parse(
      Buffer.from(value, 'base64url').toString()
    );
    if (
      Number.isSafeInteger(at) &&
      [0, 1, 2, 3].includes(rank) &&
      typeof id === 'string'
    )
      return { at: at as number, rank: rank as number, id };
  } catch {
    // Below.
  }
  throw badRequest('before: is not a value from `next`');
}

const EMPTY = { title: '', status: null, assigneeIds: [], due: null };

function changeItem(
  row: Row,
  zone: string,
  resolver: NameResolver,
  members: Member[]
): Item {
  const nameOf = memberName(members);
  const show = (kind: FieldChange['kind'], value: FieldChange['from']) => {
    if (value === null) return null;
    if (Array.isArray(value)) {
      return (
        resolver
          .people(value)
          .map(id => resolver.label(id) ?? nameOf(id))
          .join(', ') || null
      );
    }
    return kind === 'date' && typeof value === 'number'
      ? formatDate(value, zone)
      : String(value).replace(/^(\d{4})-(\d{2})-(\d{2})$/, date =>
          formatDate(Date.parse(`${date}T12:00:00Z`), 'UTC')
        );
  };
  let changes: FieldChange[] = row.changes ?? [];
  // Rows from before changes were stored: only these four were compared.
  if (row.changes === null && row.type === 'changed') {
    const from = row.previous ?? EMPTY;
    const to = row.snapshot;
    const all: FieldChange[] = [
      { field: 'Title', kind: 'text', from: from.title, to: to.title },
      { field: 'Status', kind: 'text', from: from.status, to: to.status },
      {
        field: 'Assignees',
        kind: 'people',
        from: from.assigneeIds,
        to: to.assigneeIds,
      },
      { field: 'Due date', kind: 'date', from: from.due, to: to.due },
    ];
    changes = all.filter(
      change => JSON.stringify(change.from) !== JSON.stringify(change.to)
    );
  }
  return {
    type: 'change',
    id: String(Number(row.id)),
    at: row.at.toISOString(),
    actorIds: row.actor_ids,
    kind: row.type,
    changes: changes.map(({ field, kind, from, to }) => ({
      field,
      from: show(kind, from),
      to: show(kind, to),
    })),
  };
}
