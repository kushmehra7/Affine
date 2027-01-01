import type * as Y from 'yjs';

import type { AccessService } from '../access/service.js';
import { AffineError, type Member } from '../affine/api.js';
import type { Board, Card } from '../board/read.js';
import { setValue } from '../board/write.js';
import type { Database } from '../db/index.js';
import type { Logger } from '../log.js';
import {
  type Accepted,
  decidersOf,
  isProtected,
  normalValue,
  sameValue,
  type StoredColumn,
  storedColumns,
  valueText,
} from './protected.js';
import { fileRequest, protectedSettings } from './store.js';

export interface Loaded {
  doc: Y.Doc;
  boards: Board[];
  clock: number;
  /** Who changed the doc since the last look, without the bot. */
  editorIds: string[];
}

interface Violation {
  board: Board;
  card: Card;
  column: StoredColumn;
  accepted: unknown;
  wanted: unknown;
  editorId: string;
  deciderIds: string[];
}

export interface GuardDeps {
  db: Database;
  access: Pick<AccessService, 'people'>;
  members: (workspaceId: string, fresh: boolean) => Promise<Member[]>;
  log: Logger;
}

/**
 * Puts protected values back when somebody changed them past the app, and files
 * the change as a request. Without knowing who it was, the new value stays: the
 * creator's own change must never be undone.
 */
export class ProtectedGuard {
  constructor(private readonly deps: GuardDeps) {}

  private async violations(
    workspaceId: string,
    docId: string,
    { boards, editorIds }: Loaded
  ): Promise<Violation[]> {
    if (!editorIds.length) return [];
    const { db, access } = this.deps;
    const [settings, { rows }] = await Promise.all([
      protectedSettings(db, workspaceId),
      // Only what was compared before, and not while a board is read quietly.
      db.query(
        `SELECT c.card_id, c.created_by, c.protected_values FROM cards c
         JOIN docs d USING (workspace_id, doc_id)
         WHERE c.workspace_id = $1 AND c.doc_id = $2 AND c.deleted_at IS NULL
           AND d.state = 'active' AND NOT d.read_again`,
        [workspaceId, docId]
      ),
    ]);
    const stored = new Map(rows.map(row => [row.card_id as string, row]));
    const found: Omit<Violation, 'deciderIds' | 'editorId'>[] = [];
    for (const board of boards) {
      const columns = storedColumns(board).filter(column =>
        isProtected(column, settings)
      );
      for (const card of board.cards) {
        const row = stored.get(card.id);
        if (!row) continue;
        for (const column of columns) {
          const accepted: Accepted | undefined =
            row.protected_values[column.id];
          // New, or converted: a change of the board. Its values count now.
          if (!accepted || accepted.type !== column.type) continue;
          const wanted = normalValue(card.cells[column.id]);
          if (sameValue(accepted.value, wanted)) continue;
          found.push({ board, card, column, accepted: accepted.value, wanted });
        }
      }
    }
    if (!found.length) return [];
    const admins = await access.people(workspaceId, 'service_admins');
    let members = await this.deps.members(workspaceId, false);
    const creatorOf = (cardId: string): string | null =>
      stored.get(cardId)!.created_by;
    if (
      found.some(({ card }) => {
        const creator = creatorOf(card.id);
        return creator && !members.some(({ id }) => id === creator);
      })
    ) {
      members = await this.deps.members(workspaceId, true);
    }
    return found.flatMap(item => {
      const deciderIds = decidersOf(creatorOf(item.card.id), members, admins);
      // Nobody could decide, or one of the editors may do this.
      if (!deciderIds.length || editorIds.some(id => deciderIds.includes(id)))
        return [];
      return [{ ...item, deciderIds, editorId: editorIds[0]! }];
    });
  }

  /**
   * Returns what the board holds afterwards. `reload` reads the doc again, so
   * that a value set in the meantime is not overwritten.
   */
  async check(
    workspaceId: string,
    docId: string,
    zone: string,
    loaded: Loaded,
    reload: () => Promise<Loaded>,
    push: (update: Uint8Array) => Promise<void>,
    read: (doc: Y.Doc) => Board[]
  ): Promise<Loaded> {
    if (!(await this.violations(workspaceId, docId, loaded)).length)
      return loaded;
    const fresh = await reload();
    loaded.doc.destroy();
    const found = await this.violations(workspaceId, docId, fresh);
    if (!found.length) return fresh;
    const { db, log } = this.deps;
    const members = await this.deps.members(workspaceId, false);
    const nameOf = (id: string) =>
      members.find(member => member.id === id)?.name ?? 'Former member';
    const file = async (item: Violation) => {
      const { column, accepted, wanted } = item;
      const request = await fileRequest(db, {
        workspaceId,
        docId,
        cardId: item.card.id,
        boardId: item.board.id,
        cardTitle: item.card.title,
        column,
        from: accepted,
        to: wanted,
        fromText: valueText(column, accepted, zone, nameOf),
        toText: valueText(column, wanted, zone, nameOf),
        requestedBy: item.editorId,
        reason: null,
        deciderIds: item.deciderIds,
      });
      return request.id as string;
    };
    // Filed first: a crash in between then loses no request, and the next look
    // finds the same difference again.
    const requestIds: string[] = [];
    for (const item of found) requestIds.push(await file(item));
    try {
      for (const { board, card, column, accepted } of found) {
        await push(setValue(fresh.doc, board, card.id, column, accepted));
      }
    } catch (error) {
      if (!(error instanceof AffineError) || !error.denied) throw error;
      // The value stays. A refusal puts the old one back later.
      log.warn(
        { workspaceId, docId },
        'the bot may not edit this doc, protected fields are not put back'
      );
      await db.query(
        'UPDATE change_requests SET in_place = true WHERE id = ANY($1)',
        [requestIds]
      );
      return reload();
    }
    log.info(
      { workspaceId, docId, fields: found.length },
      'protected fields put back'
    );
    return { ...fresh, boards: read(fresh.doc) };
  }
}
