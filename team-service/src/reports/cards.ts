import type { Queryable } from '../db/index.js';
import type { ReportCard } from './metrics.js';

export interface StoredCard extends ReportCard {
  boardId: string;
  progress: number | null;
  /** Place of the status on the board. */
  statusRank: number;
  fields: Record<string, string>;
}

export interface DocVisibility {
  docId: string;
  storageId: string;
  title: string;
  state: 'active' | 'trashed' | 'deleted' | 'hidden';
  openToAll: boolean;
  readerIds: string[];
}

export async function loadDocs(
  db: Queryable,
  workspaceId: string
): Promise<DocVisibility[]> {
  const { rows } = await db.query(
    `SELECT doc_id, storage_id, title, state, open_to_all, reader_ids FROM docs
     WHERE workspace_id = $1 AND is_board AND state <> 'hidden'`,
    [workspaceId]
  );
  return rows.map(row => ({
    docId: row.doc_id,
    storageId: row.storage_id,
    title: row.title,
    state: row.state,
    openToAll: row.open_to_all,
    readerIds: row.reader_ids,
  }));
}

/** Cards of the given docs. The caller has checked that they may be read. */
export async function loadCards(
  db: Queryable,
  workspaceId: string,
  docIds: string[]
): Promise<StoredCard[]> {
  const { rows } = await db.query(
    `SELECT c.*, array_position(b.statuses, c.status) AS status_rank
     FROM cards c LEFT JOIN boards b USING (workspace_id, doc_id, board_id)
     WHERE c.workspace_id = $1 AND c.doc_id = ANY($2)`,
    [workspaceId, docIds]
  );
  const ms = (value: Date | null) => value?.getTime() ?? null;
  return rows.map(row => ({
    docId: row.doc_id,
    cardId: row.card_id,
    boardId: row.board_id,
    title: row.title,
    status: row.status,
    assigneeIds: row.assignee_ids,
    due: ms(row.due),
    priority: row.priority,
    progress: row.progress,
    statusRank: row.status_rank ?? 999,
    fields: row.fields,
    done: row.done,
    deleted: row.deleted_at !== null,
    createdAt: ms(row.created_at),
    closedAt: ms(row.closed_at),
    closedAssigneeIds: row.closed_assignee_ids ?? [],
    closedDue: ms(row.closed_due),
    closedFrom: row.closed_from,
  }));
}

/**
 * Whether a member may see cards of this doc, from the roles AFFiNE gave last.
 * Used where the person is not there to ask AFFiNE themselves. The workspace
 * owner can open every doc, that is a rule of AFFiNE.
 */
export const mayRead = (
  doc: Pick<DocVisibility, 'readerIds' | 'openToAll'>,
  member: { id: string; role: string }
) =>
  member.role === 'Owner' ||
  doc.readerIds.includes(member.id) ||
  (doc.openToAll && member.role !== 'External');

/**
 * The docs whose cards a person may see, from the ids AFFiNE lets their own
 * session read. A deleted doc cannot be asked about any more: there the roles
 * it had last decide.
 */
export const visibleTo = (
  docs: DocVisibility[],
  readable: Set<string>,
  person: { id: string; role: string }
) =>
  docs.filter(doc =>
    doc.state === 'deleted' ? mayRead(doc, person) : readable.has(doc.storageId)
  );
