import { afterAll, beforeAll, expect, it } from 'vitest';

import type { Database } from '../../src/db/index.js';
import { silentLogger } from '../../src/log.js';
import { Leader } from '../../src/worker/leader.js';
import { until } from '../helpers/affine.js';
import { freshDatabase } from '../helpers/db.js';

let db: Database;
beforeAll(async () => {
  db = await freshDatabase();
});
afterAll(() => db.close());

it('lets one process work and another take over', async () => {
  const running = new Set<string>();
  const make = (name: string) =>
    new Leader(
      db,
      silentLogger,
      {
        start: async () => void running.add(name),
        stop: async () => void running.delete(name),
      },
      50
    );
  const [first, second] = [make('first'), make('second')];
  first.start();
  await until('first', () => first.active);
  second.start();
  await new Promise(resolve => setTimeout(resolve, 300));
  expect([...running]).toEqual(['first']);

  // The first loses its connection, and with it the lock.
  await db.query(
    `SELECT pg_terminate_backend(pid) FROM pg_locks
     WHERE locktype = 'advisory' AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`
  );
  await until('somebody again', () => first.active || second.active);
  expect(running.size).toBe(1);
  await first.stop();
  await until('second', () => second.active);
  expect([...running]).toEqual(['second']);
  await second.stop();
  expect(running.size).toBe(0);
});
