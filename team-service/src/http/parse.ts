import type { z } from 'zod';

import { badRequest } from '../errors.js';

export function parse<T extends z.ZodType>(
  schema: T,
  value: unknown
): z.output<T> {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw badRequest(
      result.error.issues
        .slice(0, 20)
        .map(({ path, message }) => `${path.join('.') || 'body'}: ${message}`)
        .join('; ')
    );
  }
  return result.data;
}
