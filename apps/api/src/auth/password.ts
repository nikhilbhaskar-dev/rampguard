import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Deliberately slow, and needs about 32 MB per guess. That is barely noticeable for one login
// but makes trying billions of passwords from a stolen database very expensive.
const COST = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 32;

function derive(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const options = { ...cost, maxmem: 64 * 1024 * 1024 };
    // normalize: the same accented letter can be typed as different bytes on different devices.
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

/** Stores the cost with the hash, so it can be raised later without breaking old passwords. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [name, N, r, p, salt, expected] = stored.split('$');
  if (name !== 'scrypt' || salt === undefined || expected === undefined) return false;
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  const actual = await derive(password, Buffer.from(salt, 'base64'), cost);
  const expectedKey = Buffer.from(expected, 'base64');
  // Takes the same time wherever the first difference is, so timing reveals nothing.
  return actual.length === expectedKey.length && timingSafeEqual(actual, expectedKey);
}
