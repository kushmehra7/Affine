import { timingSafeEqual } from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { Config } from '../config.js';
import { sha256 } from '../crypto.js';
import { notFound, unauthenticated } from '../errors.js';
import { parse } from '../http/parse.js';
import { RateLimit } from '../http/rate-limit.js';
import { MAX_IMAGE_BYTES, type ScreenService } from './service.js';

const MAX_SCREENS = 5000;
export const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const product = z.string().regex(/^[a-z0-9-]{1,40}$/);
export const screenKey = z.string().regex(/^[\w./-]{1,200}$/);
export const screenTitle = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(value => !/\p{Cc}/u.test(value), 'must be a single line');

const Check = z.strictObject({ images: z.array(hash).max(MAX_SCREENS) });
const Publish = z.strictObject({
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullish(),
  takenAt: z.iso.datetime({ offset: true }).pipe(z.coerce.date()),
  allowShrink: z.boolean().optional(),
  screens: z
    .array(
      z.strictObject({
        key: screenKey,
        area: screenTitle,
        title: screenTitle,
        image: hash,
        stale: z.boolean().optional(),
      })
    )
    .min(1)
    .max(MAX_SCREENS),
});

/**
 * Where the nightly job sends its pictures. It has no AFFiNE account, only the
 * token from the environment, and that token opens nothing else.
 */
export function registerScreenUpload(
  app: FastifyInstance,
  config: Config,
  screens: ScreenService
) {
  const perAddress = new RateLimit(6000);
  const expected =
    config.SCREENS_UPLOAD_TOKEN && sha256(config.SCREENS_UPLOAD_TOKEN);

  const check = (request: FastifyRequest) => {
    perAddress.hit(request.ip);
    if (!expected) throw notFound();
    const [, token] =
      /^Bearer (\S{1,400})$/.exec(request.headers.authorization ?? '') ?? [];
    if (!token || !timingSafeEqual(sha256(token), expected))
      throw unauthenticated('This upload token is not valid.');
  };

  app.register(async upload => {
    upload.addContentTypeParser(
      'image/png',
      { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES },
      (_request, body, done) => done(null, body)
    );
    // Before the body is read, so that a stranger cannot send megabytes.
    upload.addHook('onRequest', async request => check(request));

    upload.post(
      '/team-api/v1/screens/missing',
      { bodyLimit: 1024 * 1024 },
      async request => ({
        missing: await screens.missing(parse(Check, request.body).images),
      })
    );
    upload.put(
      '/team-api/v1/screens/images/:hash',
      { bodyLimit: MAX_IMAGE_BYTES },
      async request => {
        const { hash: id } = parse(z.object({ hash }), request.params);
        await screens.addImage(
          id,
          Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
        );
        return { stored: true };
      }
    );
    upload.put(
      '/team-api/v1/screens/sets/:product',
      { bodyLimit: 4 * 1024 * 1024 },
      async request => {
        const params = parse(z.object({ product }), request.params);
        const { commit, ...set } = parse(Publish, request.body);
        return screens.publish(params.product, {
          ...set,
          commit: commit ?? null,
        });
      }
    );
  });
}
