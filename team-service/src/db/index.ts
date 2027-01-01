import pg from 'pg';

// Ids and clocks fit in a double; pg would return bigint as text.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
// Keep `date` as YYYY-MM-DD, without a time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, value => value);

export type Row = Record<string, any>;

export interface Queryable {
  query<T extends Row = Row>(
    sql: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export class Database implements Queryable {
  readonly pool: pg.Pool;

  constructor(url: string, onError: (error: Error) => void = () => {}) {
    this.pool = new pg.Pool({
      connectionString: url,
      max: 10,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 30_000,
    });
    // Without a listener a dropped idle connection would end the process.
    this.pool.on('error', onError);
  }

  query<T extends Row = Row>(sql: string, values?: unknown[]) {
    return this.pool.query<T>(sql, values);
  }

  async transaction<T>(run: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      throw error;
    } finally {
      client.release(broken);
    }
  }

  /** Runs `run` while holding a lock that other processes respect. */
  async withLock<T>(
    name: string,
    run: (client: Queryable) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        name,
      ]);
      return await run(client);
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [name])
        .catch((e: Error) => (broken = e));
      client.release(broken);
    }
  }

  close() {
    return this.pool.end();
  }
}

export const ensureWorkspace = (db: Queryable, workspaceId: string) =>
  db.query(
    'INSERT INTO workspaces (workspace_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [workspaceId]
  );
