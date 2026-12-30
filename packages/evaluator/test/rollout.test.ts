import { describe, expect, it } from 'vitest';
import { BUCKET_COUNT, evaluate, getBucket, type FlagConfig } from '../src/index.js';

// User IDs are fixed, not random, so these tests give the same result on every run.
const USER_COUNT = 100_000;
const makeIds = (toId: (n: number) => string): string[] =>
  Array.from({ length: USER_COUNT }, (_, n) => toId(n));

const userIds = makeIds((n) => `user-${String(n)}`);

const flagAt = (rolloutBps: number, key = 'new-checkout', salt = 'salt-1'): FlagConfig => ({
  key,
  salt,
  enabled: true,
  rolloutBps,
  rules: [],
});

const includedUsers = (flag: FlagConfig, ids = userIds): Set<string> =>
  new Set(ids.filter((id) => evaluate(flag, { id }).enabled));

/**
 * How far a truly random split would normally stray from the target. Four standard deviations
 * is strict enough to catch a poor hash while allowing normal variation.
 */
const allowedGap = (share: number): number => 4 * Math.sqrt((share * (1 - share)) / USER_COUNT);

describe('stable buckets', () => {
  // Computed by a separate Python implementation. These numbers must never change. If this fails, live users would switch groups.
  it.each([
    ['new-checkout', 'salt-1', 'user-1', 8655],
    ['new-checkout', 'salt-1', 'user-2', 1241],
    ['new-checkout', 'salt-2', 'user-1', 6894],
    ['dark-mode', 'salt-1', 'user-1', 3996],
    ['new-checkout', 'salt-1', 'उपयोगकर्ता', 2494],
  ])('%s / %s / %s', (key, salt, id, expected) => {
    expect(getBucket(key, salt, id)).toBe(expected);
  });

  it('are whole numbers from 0 to 9999', () => {
    const invalid = userIds
      .map((id) => getBucket('new-checkout', 'salt-1', id))
      .filter((b) => !Number.isInteger(b) || b < 0 || b >= BUCKET_COUNT);
    expect(invalid).toEqual([]);
  });
});

describe('raising the percentage', () => {
  it('includes nobody at 0% and everybody at 100%', () => {
    expect(includedUsers(flagAt(0)).size).toBe(0);
    expect(includedUsers(flagAt(BUCKET_COUNT)).size).toBe(USER_COUNT);
  });

  it('never removes a user who was already included', () => {
    let previous = new Set<string>();
    for (const bps of [1, 10, 100, 500, 1_000, 1_001, 2_000, 5_000, 7_500, 9_999, 10_000]) {
      const current = includedUsers(flagAt(bps));
      const lost = [...previous].filter((id) => !current.has(id));
      expect(lost, `lost users at ${String(bps)} bps`).toEqual([]);
      expect(current.size).toBeGreaterThan(previous.size);
      previous = current;
    }
  });
});

describe('rollout distribution over 100,000 users', () => {
  it.each([10, 100, 500, 1_000, 2_500, 5_000, 9_000])('is accurate at %i bps', (bps) => {
    const share = bps / BUCKET_COUNT;
    const actual = includedUsers(flagAt(bps)).size / USER_COUNT;
    expect(Math.abs(actual - share)).toBeLessThan(allowedGap(share));
  });

  it.each([
    ['plain numbers', makeIds(String)],
    ['emails', makeIds((n) => `person${String(n)}@example.com`)],
    ['zero-padded', makeIds((n) => String(n).padStart(36, '0'))],
  ])('is accurate at 10%% for %s', (_name, ids) => {
    const actual = includedUsers(flagAt(1_000), ids).size / USER_COUNT;
    expect(Math.abs(actual - 0.1)).toBeLessThan(allowedGap(0.1));
  });

  it('spreads users evenly across the whole range, without clumps', () => {
    const groups = new Array<number>(100).fill(0);
    for (const id of userIds) {
      const group = Math.floor(getBucket('new-checkout', 'salt-1', id) / 100);
      groups[group] = (groups[group] ?? 0) + 1;
    }
    // Chi-square: total squared distance from a perfectly even 1,000 per group.
    // With 100 groups, random data goes above 149 only about 1 time in 1,000.
    const expected = USER_COUNT / groups.length;
    const chiSquare = groups.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
    expect(chiSquare).toBeLessThan(149);
  });
});

describe('independence', () => {
  // If two 10% groups are unrelated, about 10% of 10% (1%) of users are in both.
  it.each([
    ['different flags', flagAt(1_000, 'dark-mode')],
    ['the same flag with a different salt', flagAt(1_000, 'new-checkout', 'salt-2')],
  ])('%s pick unrelated users', (_name, other) => {
    const otherUsers = includedUsers(other);
    const both = [...includedUsers(flagAt(1_000))].filter((id) => otherUsers.has(id));
    expect(Math.abs(both.length / USER_COUNT - 0.01)).toBeLessThan(allowedGap(0.01));
  });
});
