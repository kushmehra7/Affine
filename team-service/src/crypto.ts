import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const VERSION = 'v1';

const keyId = (key: Buffer) =>
  createHash('sha256').update(key).digest('hex').slice(0, 8);

/**
 * AES-256-GCM. The context (for example `slack-token:<workspace>`) is
 * authenticated, so a stored value cannot be moved to another row.
 */
export function encrypt(key: Buffer, context: string, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return [
    VERSION,
    keyId(key),
    iv.toString('base64url'),
    body.toString('base64url'),
  ].join('.');
}

export function decrypt(keys: Buffer[], context: string, stored: string) {
  const [version, id, iv, body] = stored.split('.');
  const key = keys.find(candidate => keyId(candidate) === id);
  if (version !== VERSION || !key || !iv || !body) {
    throw new Error('Stored secret cannot be read with the configured key');
  }
  const bytes = Buffer.from(body, 'base64url');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
    { authTagLength: 16 }
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    decipher.update(bytes.subarray(0, -16)),
    decipher.final(),
  ]).toString('utf8');
}

export const sha256 = (value: string) =>
  createHash('sha256').update(value).digest();

/**
 * A key that needs both the server key and a secret the server does not store.
 * Used for the AFFiNE session behind an MCP token: the database together with
 * the server key is not enough to act as that person.
 */
export const deriveKey = (serverKey: Buffer, secret: string, info: string) =>
  Buffer.from(hkdfSync('sha256', secret, serverKey, info, 32));
