import { murmur3 } from './murmur3.js';

export const BUCKET_COUNT = 10_000;

/**
 * Gives a user a fixed place from 0 to 9999 for one flag.
 *
 * Changing this formula would move every user of every flag, so a test pins known results.
 */
export function getBucket(flagKey: string, salt: string, userId: string): number {
  return murmur3(`${flagKey}:${salt}:${userId}`) % BUCKET_COUNT;
}
