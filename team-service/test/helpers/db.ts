import { Database } from '../../src/db/index.js';
import { migrate } from '../../src/db/migrate.js';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://affine:affine@localhost:5436/team_service_test';

/** Empties the test database. Refuses to touch any other. */
export async function freshDatabase() {
  const db = new Database(TEST_DATABASE_URL);
  const { rows } = await db.query('SELECT current_database() AS name');
  if (rows[0]!.name !== 'team_service_test')
    throw new Error('Not the test database');
  await db.query('DROP SCHEMA public CASCADE');
  await db.query('CREATE SCHEMA public');
  await migrate(db);
  return db;
}
