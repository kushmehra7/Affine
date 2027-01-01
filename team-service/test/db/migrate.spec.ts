import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { migrate } from '../../src/db/migrate.js';
import { freshDatabase } from '../helpers/db.js';

it('updates a database that is in use', async () => {
  const db = await freshDatabase();
  const directory = await mkdtemp(join(tmpdir(), 'team-service-'));
  try {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
    const source = join(import.meta.dirname, '../../migrations');
    await cp(join(source, '001_init.sql'), join(directory, '001_init.sql'));
    expect(await migrate(db, directory)).toEqual(['001_init.sql']);
    await db.query("INSERT INTO workspaces (workspace_id) VALUES ('w')");
    await db.query("INSERT INTO slack_settings (workspace_id) VALUES ('w')");
    await db.query(
      `INSERT INTO docs (workspace_id, doc_id, storage_id, is_board, clock)
       VALUES ('w', 'board', 'board', true, 5), ('w', 'text', 'text', false, 5)`
    );
    expect(await migrate(db)).toEqual([
      '002_named_assignees_and_tables.sql',
      '003_card_activity.sql',
      '004_screens.sql',
    ]);
    const { rows } = await db.query(
      'SELECT doc_id, clock, read_again FROM docs ORDER BY doc_id'
    );
    // Boards are read again, texts are not.
    expect(rows).toEqual([
      { doc_id: 'board', clock: 0, read_again: true },
      { doc_id: 'text', clock: 5, read_again: false },
    ]);
    const settings = await db.query(
      'SELECT channel_shows, days_off FROM slack_settings'
    );
    expect(settings.rows).toEqual([{ channel_shows: 'high', days_off: [] }]);
  } finally {
    await rm(directory, { recursive: true });
    await db.close();
  }
});
