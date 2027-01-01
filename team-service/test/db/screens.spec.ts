import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type Database, ensureWorkspace } from '../../src/db/index.js';
import { type ScreenInput, ScreenService } from '../../src/screens/service.js';
import { freshDatabase } from '../helpers/db.js';
import { png } from '../helpers/png.js';

let db: Database;
let screens: ScreenService;

beforeAll(async () => {
  db = await freshDatabase();
  screens = new ScreenService(db);
});
afterAll(() => db.close());
beforeEach(() => db.query('TRUNCATE screens, screen_sets, screen_images'));

const picture = async (content: string) => {
  const { data, hash } = png(360, 800, content);
  await screens.addImage(hash, data);
  return hash;
};
const screen = (key: string, image: string, more = {}): ScreenInput => ({
  key,
  area: 'Orders',
  title: key,
  image,
  ...more,
});
const publish = (list: ScreenInput[], allowShrink?: boolean) =>
  screens.publish('mobile', {
    commit: 'abcdef1',
    takenAt: new Date('2027-01-01T18:30:00Z'),
    screens: list,
    allowShrink,
  });
const shown = async () =>
  Object.fromEntries(
    (await screens.list()).screens.map(({ key, image }) => [key, image])
  );

describe('pictures of screens', () => {
  it('asks only for pictures it does not have, and checks them', async () => {
    const a = await picture('a');
    const b = png(360, 800, 'b');
    expect(await screens.missing([a, b.hash, b.hash])).toEqual([b.hash]);
    await expect(screens.addImage(a, b.data)).rejects.toThrow('checksum');
    const text = Buffer.from('<svg onload=alert(1)>');
    const { createHash } = await import('node:crypto');
    await expect(
      screens.addImage(createHash('sha256').update(text).digest('hex'), text)
    ).rejects.toThrow('not a PNG');
  });

  it('shows a set only when it is complete', async () => {
    const a = await picture('a');
    await publish([screen('one', a)]);
    await expect(
      publish([screen('one', a), screen('two', 'f'.repeat(64))])
    ).rejects.toThrow('1 pictures have not been sent');
    await expect(publish([screen('one', a), screen('one', a)])).rejects.toThrow(
      'twice'
    );
    expect(await shown()).toEqual({ one: a });
    expect((await screens.list()).sets).toEqual([
      {
        product: 'mobile',
        commit: 'abcdef1',
        takenAt: '2027-01-01T18:30:00.000Z',
      },
    ]);
  });

  it('notices what changed, and keeps newer pictures over stale ones', async () => {
    const [a, b, c] = [
      await picture('a'),
      await picture('b'),
      await picture('c'),
    ];
    await publish([screen('one', a), screen('two', a)]);
    expect(await publish([screen('one', b), screen('two', a)])).toEqual({
      screens: 2,
      changed: 1,
      removed: 0,
    });
    expect(
      await publish([screen('one', a, { stale: true }), screen('two', c)])
    ).toMatchObject({ changed: 1 });
    expect(await shown()).toEqual({ one: b, two: c });
  });

  it('refuses a night that lost most screens', async () => {
    const a = await picture('a');
    await publish(['1', '2', '3'].map(key => screen(key, a)));
    await expect(publish([screen('1', a)])).rejects.toMatchObject({
      status: 409,
    });
    expect(Object.keys(await shown())).toHaveLength(3);
    expect(await publish([screen('1', a)], true)).toMatchObject({ removed: 2 });
    expect(Object.keys(await shown())).toEqual(['1']);
    // Back again.
    await publish([screen('1', a), screen('2', a)]);
    expect(Object.keys(await shown())).toEqual(['1', '2']);
  });

  it('deletes old pictures, but never one that is on a card', async () => {
    const [old, kept, now] = [
      await picture('old'),
      await picture('kept'),
      await picture('now'),
    ];
    await publish([screen('one', old), screen('two', kept)]);
    await screens.keep([kept]);
    await publish([screen('one', now), screen('two', now)]);
    await db.query(
      "UPDATE screen_images SET current_at = now() - interval '31 days' WHERE hash <> $1",
      [now]
    );
    await publish([screen('one', now), screen('two', now)]);
    await expect(screens.image(old)).rejects.toMatchObject({ status: 404 });
    expect((await screens.image(kept)).equals(png(360, 800, 'kept').data)).toBe(
      true
    );
    await expect(screens.keep([old])).rejects.toMatchObject({ status: 404 });
  });

  it('keeps a name somebody chose', async () => {
    const a = await picture('a');
    await ensureWorkspace(db, 'names');
    await publish([screen('one', a)]);
    await screens.rename('names', 'mira', 'mobile', 'one', 'Order is done');
    await publish([screen('one', a)]);
    expect((await screens.list()).screens[0]!.title).toBe('Order is done');
    await screens.rename('names', 'mira', 'mobile', 'one', null);
    expect((await screens.list()).screens[0]!.title).toBe('one');
    await expect(
      screens.rename('names', 'mira', 'mobile', 'nope', 'x')
    ).rejects.toMatchObject({ status: 404 });
  });
});
