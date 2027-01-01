import { createHash } from 'node:crypto';

import { audit } from '../access/service.js';
import type { Database } from '../db/index.js';
import { ApiError, badRequest, notFound } from '../errors.js';

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
/** A picture nobody picked goes this long after it was last current. */
const KEEP_UNUSED_DAYS = 30;

export interface ScreenInput {
  key: string;
  area: string;
  title: string;
  image: string;
  /** The job could not draw this one again. A newer picture we have stays. */
  stale?: boolean;
}

export interface ScreenSet {
  commit: string | null;
  takenAt: Date;
  screens: ScreenInput[];
  /** Accept it although many screens are gone. */
  allowShrink?: boolean;
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function pngSize(data: Buffer) {
  if (data.length < 24 || !data.subarray(0, 16).equals(PNG)) return undefined;
  const [width, height] = [data.readUInt32BE(16), data.readUInt32BE(20)];
  const fine = (size: number) => size > 0 && size <= 20_000;
  return fine(width) && fine(height) ? { width, height } : undefined;
}

/** Pictures of screens: received from the nightly job, shown in the app. */
export class ScreenService {
  constructor(private readonly db: Database) {}

  // For the job ---------------------------------------------------------------

  async missing(hashes: string[]) {
    const { rows } = await this.db.query(
      'SELECT hash FROM screen_images WHERE hash = ANY($1)',
      [hashes]
    );
    const known = new Set(rows.map(row => row.hash as string));
    return [...new Set(hashes)].filter(hash => !known.has(hash));
  }

  async addImage(hash: string, data: Buffer) {
    if (createHash('sha256').update(data).digest('hex') !== hash)
      throw badRequest('The picture does not match its checksum.');
    const size = pngSize(data);
    if (!size) throw badRequest('This is not a PNG picture.');
    await this.db.query(
      `INSERT INTO screen_images (hash, data, width, height) VALUES ($1, $2, $3, $4)
       ON CONFLICT (hash) DO UPDATE SET current_at = now()`,
      [hash, data, size.width, size.height]
    );
  }

  /**
   * Makes a complete set the current one, or changes nothing. Until then people
   * see the set of the night before.
   */
  async publish(product: string, set: ScreenSet) {
    const { screens } = set;
    if (new Set(screens.map(({ key }) => key)).size !== screens.length)
      throw badRequest('A screen is listed twice.');
    return this.db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `screens:${product}`,
      ]);
      const { rows: absent } = await tx.query(
        `SELECT DISTINCT wanted FROM unnest($1::text[]) AS wanted
         WHERE NOT EXISTS (SELECT 1 FROM screen_images WHERE hash = wanted)`,
        [screens.map(({ image }) => image)]
      );
      if (absent.length)
        throw badRequest(`${absent.length} pictures have not been sent yet.`);
      const { rows: before } = await tx.query(
        'SELECT count(*) AS count FROM screens WHERE product = $1 AND removed_at IS NULL',
        [product]
      );
      if (!set.allowShrink && screens.length < before[0]!.count / 2) {
        throw new ApiError(
          409,
          'TOO_FEW_SCREENS',
          `Only ${screens.length} screens instead of ${before[0]!.count}. The old set stays.`
        );
      }
      const list = JSON.stringify(screens);
      const { rows: changed } = await tx.query(
        `INSERT INTO screens AS s (product, key, area, title, image)
         SELECT $1, key, area, title, image
         FROM jsonb_to_recordset($2::jsonb) AS n(key text, area text, title text, image text)
         ON CONFLICT (product, key) DO UPDATE SET
           area = excluded.area, title = excluded.title, removed_at = NULL,
           image = CASE WHEN s.key = ANY($3) THEN s.image ELSE excluded.image END,
           changed_at = CASE WHEN s.key = ANY($3) OR s.image = excluded.image
             THEN s.changed_at ELSE now() END
         RETURNING changed_at = now() AS changed`,
        [product, list, screens.filter(s => s.stale).map(({ key }) => key)]
      );
      const { rowCount: removed } = await tx.query(
        `UPDATE screens SET removed_at = now()
         WHERE product = $1 AND removed_at IS NULL AND NOT key = ANY($2)`,
        [product, screens.map(({ key }) => key)]
      );
      await tx.query(
        `INSERT INTO screen_sets (product, commit_id, taken_at) VALUES ($1, $2, $3)
         ON CONFLICT (product) DO UPDATE SET
           commit_id = excluded.commit_id, taken_at = excluded.taken_at, published_at = now()`,
        [product, set.commit, set.takenAt]
      );
      await tx.query(
        `UPDATE screen_images SET current_at = now()
         WHERE hash IN (SELECT image FROM screens WHERE removed_at IS NULL)`
      );
      // A removed screen keeps its entry, and so its last picture.
      await tx.query(
        `DELETE FROM screen_images i WHERE NOT kept
           AND current_at < now() - make_interval(days => $1)
           AND NOT EXISTS (SELECT 1 FROM screens WHERE image = i.hash)`,
        [KEEP_UNUSED_DAYS]
      );
      return {
        screens: screens.length,
        changed: changed.filter(row => row.changed).length,
        removed: removed ?? 0,
      };
    });
  }

  // For the app ---------------------------------------------------------------

  async list() {
    const [{ rows: sets }, { rows }] = await Promise.all([
      this.db.query('SELECT * FROM screen_sets ORDER BY product'),
      this.db.query(
        `SELECT s.*, width, height FROM screens s JOIN screen_images ON hash = image
         WHERE removed_at IS NULL ORDER BY product, lower(area), key`
      ),
    ]);
    return {
      sets: sets.map(row => ({
        product: row.product as string,
        commit: row.commit_id as string | null,
        takenAt: row.taken_at.toISOString() as string,
      })),
      screens: rows.map(row => ({
        product: row.product as string,
        key: row.key as string,
        area: row.area as string,
        title: (row.custom_title ?? row.title) as string,
        image: row.image as string,
        width: row.width as number,
        height: row.height as number,
        changedAt: row.changed_at.toISOString() as string,
      })),
    };
  }

  async image(hash: string): Promise<Buffer> {
    const { rows } = await this.db.query(
      'SELECT data FROM screen_images WHERE hash = $1',
      [hash]
    );
    if (!rows[0]) throw notFound('This picture does not exist any more.');
    return rows[0].data;
  }

  /** Called before a picture is put on a card, which it then outlives. */
  async keep(hashes: string[]) {
    const { rowCount } = await this.db.query(
      'UPDATE screen_images SET kept = true WHERE hash = ANY($1)',
      [hashes]
    );
    if (rowCount !== new Set(hashes).size)
      throw notFound('This picture does not exist any more. Reload the list.');
  }

  async rename(
    workspaceId: string,
    actorId: string,
    product: string,
    key: string,
    title: string | null
  ) {
    const { rowCount } = await this.db.query(
      'UPDATE screens SET custom_title = $3 WHERE product = $1 AND key = $2',
      [product, key, title]
    );
    if (!rowCount) throw notFound('There is no such screen.');
    await audit(this.db, workspaceId, actorId, 'screens.rename', {
      product,
      key,
      title,
    });
  }
}
