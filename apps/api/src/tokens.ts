import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes. Impossible to guess, which is why a fast hash is enough to store it. */
export const createToken = (prefix = ''): string => prefix + randomBytes(32).toString('base64url');

export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();
