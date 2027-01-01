import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Database } from './index.js';

// `src/db` and `dist/db` are at the same depth.
const DIRECTORY = join(import.meta.dirname, '../../migrations');

/** Applies new files from `migrations/` in order, each in a transaction. */
export async function migrate(db: Database, directory = DIRECTORY) {
  const files = (await readdir(directory))
    .filter(name => /^\d+_.+\.sql$/.test(name))
    .sort();
  const applied: string[] = [];
  await db.withLock('team-service:migrate', async () => {
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await db.query(
      'SELECT name, checksum FROM schema_migrations'
    );
    const done = new Map(rows.map(row => [row.name, row.checksum]));
    for (const name of files) {
      // Same checksum whatever the line endings of the checkout are.
      const sql = (await readFile(join(directory, name), 'utf8')).replaceAll(
        '\r\n',
        '\n'
      );
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== checksum) {
          throw new Error(`Migration ${name} was changed after it was applied`);
        }
        continue;
      }
      await db.transaction(async tx => {
        await tx.query(sql);
        await tx.query(
          'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
          [name, checksum]
        );
      });
      applied.push(name);
    }
  });
  return applied;
}
