import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

/** Starts like a picture of this size. Nobody decodes it. */
export function png(width: number, height: number, content = '') {
  const head = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const size = Buffer.alloc(8);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  const data = Buffer.concat([head, size, deflateSync(content)]);
  return { data, hash: createHash('sha256').update(data).digest('hex') };
}
