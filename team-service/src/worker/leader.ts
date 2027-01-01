import { setTimeout as sleep } from 'node:timers/promises';

import type { Database } from '../db/index.js';
import { errorInfo, type Logger } from '../log.js';

/**
 * Lets only one process watch boards and send messages, also while a new
 * version starts next to the old one. The lock ends with its connection.
 */
export class Leader {
  private readonly stopped = new AbortController();
  private loop?: Promise<void>;
  active = false;

  constructor(
    private readonly db: Database,
    private readonly log: Logger,
    private readonly work: { start(): Promise<void>; stop(): Promise<void> },
    private readonly intervalMs = 10_000
  ) {}

  start() {
    this.loop = this.run(this.stopped.signal);
  }

  async stop() {
    this.stopped.abort();
    await this.loop;
  }

  private async run(signal: AbortSignal) {
    const pause = (ms: number) =>
      sleep(ms, undefined, { signal }).catch(() => {});
    while (!signal.aborted) {
      try {
        await this.lead(signal, pause);
      } catch (error) {
        this.log.warn(errorInfo(error), 'background work stopped');
      }
      if (!signal.aborted) await pause(this.intervalMs);
    }
  }

  private async lead(
    signal: AbortSignal,
    pause: (ms: number) => Promise<unknown>
  ) {
    const client = await this.db.pool.connect();
    let broken: Error | undefined;
    const onError = (error: Error) => (broken = error);
    client.on('error', onError);
    try {
      const { rows } = await client.query(
        "SELECT pg_try_advisory_lock(hashtextextended('team-service:worker', 0)) AS locked"
      );
      if (!rows[0].locked) return;
      try {
        await this.work.start();
        this.active = true;
        while (!signal.aborted) {
          await pause(this.intervalMs);
          // Fails when the connection, and with it the lock, is gone.
          await client.query('SELECT 1');
        }
      } finally {
        this.active = false;
        await this.work.stop();
      }
    } catch (error) {
      broken = error as Error;
      throw error;
    } finally {
      client.off('error', onError);
      // Closing the connection also gives the lock back.
      client.release(broken ?? true);
    }
  }
}
