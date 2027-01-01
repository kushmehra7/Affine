import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import * as Y from 'yjs';
import { z } from 'zod';

import { AffineApi } from '../affine/api.js';
import { Bot, storedSession } from '../affine/bot.js';
import { SyncConnection } from '../affine/sync.js';
import { AssigneeNames } from '../assignees/service.js';
import { decodeDoc } from '../board/read.js';
import { tidyBoard } from '../board/tidy.js';
import { loadConfig } from '../config.js';
import { Database } from '../db/index.js';

const Plan = z.strictObject({
  workspaceId: z.string(),
  docId: z.string(),
  boardId: z.string(),
  members: z.strictObject({ field: z.string() }).optional(),
  options: z
    .strictObject({
      field: z.string(),
      add: z.array(z.string()).optional(),
      cards: z.record(z.string(), z.string()).optional(),
      remove: z.array(z.string()).optional(),
    })
    .optional(),
  deleteCards: z.array(z.string()).optional(),
  screensField: z.boolean().optional(),
});

/**
 * Cleans up one board by a plan, as the bot:
 *
 *     node dist/tools/tidy-board.js plan.json            shows what it would do
 *     node dist/tools/tidy-board.js plan.json --apply    does it
 *
 * Nobody gets a Slack message about it. AFFiNE's own version history of the page
 * has the board as it was.
 */
async function main([file, flag]: string[]) {
  if (!file || (flag !== undefined && flag !== '--apply'))
    throw new Error('Usage: tidy-board.js <plan.json> [--apply]');
  const { workspaceId, docId, ...plan } = Plan.parse(
    JSON.parse(readFileSync(file, 'utf8'))
  );
  const config = loadConfig();
  const db = new Database(config.DATABASE_URL);
  const api = new AffineApi(config.AFFINE_URL, config.AFFINE_CLIENT_VERSION);
  const bot = new Bot(api, config, storedSession(db, config));
  try {
    const resolver = await new AssigneeNames(
      db,
      config.AFFINE_BOT_EMAIL
    ).resolver(workspaceId, await bot.members(workspaceId));
    const { rows } = await db.query(
      'SELECT storage_id FROM docs WHERE workspace_id = $1 AND doc_id = $2',
      [workspaceId, docId]
    );
    const storageId: string = rows[0]?.storage_id ?? docId;
    const sync = await SyncConnection.open(
      config.AFFINE_URL,
      config.AFFINE_CLIENT_VERSION,
      await bot.auth()
    );
    try {
      await sync.join(workspaceId);
      const { update } = await sync.load(workspaceId, storageId);
      const doc = decodeDoc(update);
      const before = Y.encodeStateVector(doc);
      const report = tidyBoard(
        doc,
        plan,
        name => resolver.match(name).userId,
        () => randomBytes(8).toString('base64url')
      );
      console.log(report.join('\n') || 'nothing to do');
      if (flag !== '--apply') {
        console.log('\nNothing was changed. Add --apply to do it.');
        return;
      }
      if (!report.length) return;
      await sync.update(
        workspaceId,
        storageId,
        Y.encodeStateAsUpdate(doc, before)
      );
      // The service looks at the board some seconds from now, then quietly.
      await db.query(
        'UPDATE docs SET read_again = true WHERE workspace_id = $1 AND doc_id = $2',
        [workspaceId, docId]
      );
      console.log('\nDone.');
    } finally {
      sync.close();
    }
  } finally {
    await db.close();
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
