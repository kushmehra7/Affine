import { audit } from '../access/service.js';
import type { Database, Queryable, Row } from '../db/index.js';
import type { ProtectedSettings, StoredColumn } from './protected.js';

export type NoteKind = 'comment' | 'request' | 'decision';

/** Content of a message about a comment or a request. */
export interface OutboxNote {
  /** The comment or the request. */
  id: string;
  actorId: string;
  title: string;
  /** Comment or reason. */
  text: string | null;
  field?: string;
  from?: string | null;
  to?: string | null;
  approved?: boolean;
}

export interface NewRequest {
  workspaceId: string;
  docId: string;
  cardId: string;
  boardId: string;
  cardTitle: string;
  column: StoredColumn;
  from: unknown;
  to: unknown;
  fromText: string | null;
  toText: string | null;
  requestedBy: string;
  reason: string | null;
  deciderIds: string[];
}

/** Queues personal messages, if they are switched on right now. */
export async function queueNote(
  tx: Queryable,
  ref: { workspaceId: string; docId: string; cardId: string },
  kind: NoteKind,
  userIds: Iterable<string>,
  note: OutboxNote
) {
  const targets = [...new Set(userIds)]
    .filter(id => id !== note.actorId)
    .map(id => `user:${id}`);
  await tx.query(
    `INSERT INTO outbox (workspace_id, target, doc_id, card_id, kind, note)
     SELECT $1, target, $2, $3, $4, $5 FROM unnest($6::text[]) AS target
     WHERE EXISTS (SELECT 1 FROM slack_settings
       WHERE workspace_id = $1 AND enabled AND dm_task_updates_enabled)`,
    [
      ref.workspaceId,
      ref.docId,
      ref.cardId,
      kind,
      JSON.stringify(note),
      targets,
    ]
  );
}

/** Messages that are not true any more and were not sent yet. */
export const dropNotes = (tx: Queryable, workspaceId: string, id: string) =>
  tx.query(
    `UPDATE outbox SET state = 'dropped', settled_at = now()
     WHERE workspace_id = $1 AND state = 'pending' AND note->>'id' = $2`,
    [workspaceId, id]
  );

export async function protectedSettings(
  db: Queryable,
  workspaceId: string
): Promise<ProtectedSettings> {
  const { rows } = await db.query(
    'SELECT protect_due, protected_names FROM workspaces WHERE workspace_id = $1',
    [workspaceId]
  );
  return {
    dueDate: rows[0]?.protect_due ?? true,
    names: rows[0]?.protected_names ?? [],
  };
}

/**
 * Files a request. An older one of the same person for the same field is
 * replaced. The same wish twice, as after a crash, changes nothing.
 */
export async function fileRequest(db: Database, input: NewRequest) {
  const { workspaceId, docId, cardId, column, requestedBy } = input;
  return db.transaction(async tx => {
    await tx.query(
      'SELECT 1 FROM workspaces WHERE workspace_id = $1 FOR UPDATE',
      [workspaceId]
    );
    const { rows: before } = await tx.query(
      `SELECT * FROM change_requests WHERE workspace_id = $1 AND doc_id = $2 AND card_id = $3
         AND column_id = $4 AND requested_by = $5 AND state = 'pending' FOR UPDATE`,
      [workspaceId, docId, cardId, column.id, requestedBy]
    );
    const old = before[0];
    if (old) {
      if (
        JSON.stringify(old.to_value) === JSON.stringify(input.to) &&
        (input.reason === null || input.reason === old.reason)
      ) {
        return old;
      }
      await tx.query(
        `UPDATE change_requests SET state = 'cancelled', decided_by = $2, decided_at = clock_timestamp()
         WHERE id = $1`,
        [old.id, requestedBy]
      );
      await dropNotes(tx, workspaceId, old.id);
    }
    const { rows } = await tx.query(
      `INSERT INTO change_requests (workspace_id, doc_id, card_id, board_id, column_id, field,
         from_value, to_value, from_text, to_text, requested_by, reason, requested_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, clock_timestamp()) RETURNING *`,
      [
        workspaceId,
        docId,
        cardId,
        input.boardId,
        column.id,
        column.name,
        JSON.stringify(input.from ?? null),
        JSON.stringify(input.to ?? null),
        input.fromText,
        input.toText,
        requestedBy,
        input.reason,
      ]
    );
    const request: Row = rows[0]!;
    await queueNote(tx, input, 'request', input.deciderIds, {
      id: request.id,
      actorId: requestedBy,
      title: input.cardTitle,
      text: input.reason,
      field: column.name,
      from: input.fromText,
      to: input.toText,
    });
    await audit(tx, workspaceId, requestedBy, 'requests.file', {
      docId,
      cardId,
      requestId: request.id,
    });
    return request;
  });
}
