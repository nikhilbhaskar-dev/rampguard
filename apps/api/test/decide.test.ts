import { describe, expect, it } from 'vitest';
import { compareGroups, explainRollback, type GroupCounts } from '../src/rollback/decide.js';

const policy = { enabled: true, windowMinutes: 15, minUsersPerGroup: 100, minIncreaseBps: 500 };
const groups = (errorsOn: number, usersOn: number, errorsOff: number, usersOff: number): GroupCounts => ({
  errorsOn,
  usersOn,
  errorsOff,
  usersOff,
});

describe('compareGroups', () => {
  it.each<[string, GroupCounts, boolean]>([
    ['clearly worse', groups(30, 100, 18, 900), true],
    ['the same', groups(5, 100, 45, 900), false],
    ['clearly better', groups(0, 1000, 300, 1000), false],
    ['nobody had errors', groups(0, 1000, 0, 1000), false],
    ['everybody had errors', groups(1000, 1000, 1000, 1000), false],
    ['everybody with it fails, nobody without', groups(100, 100, 0, 900), true],
    ['one user short with the feature', groups(99, 99, 0, 900), false],
    ['one user short without it', groups(100, 100, 0, 99), false],
    ['no comparison group, as at 100%', groups(500, 1000, 0, 0), false],
    ['no users at all', groups(0, 0, 0, 0), false],
    ['a certain but tiny increase', groups(3000, 100_000, 1000, 100_000), false],
    ['exactly 5 points worse, with plenty of users', groups(1000, 10_000, 500, 10_000), true],
    ['just under 5 points worse', groups(999, 10_000, 500, 10_000), false],
    // 10% against 5% with 100 users each happens by luck about 1 time in 11.
    ['5 points worse but possibly luck', groups(10, 100, 5, 100), false],
  ])('%s', (_name, counts, expected) => {
    expect(compareGroups(counts, policy).shouldRollBack).toBe(expected);
  });

  it('does nothing when the policy is off', () => {
    const off = { ...policy, enabled: false };
    expect(compareGroups(groups(100, 100, 0, 900), off).shouldRollBack).toBe(false);
  });

  it('matches a z-score worked out by hand', () => {
    // Shared rate 40/200 = 0.2. Wobble = sqrt(0.2 * 0.8 * (1/100 + 1/100)) = 0.05657.
    // Gap 0.3 - 0.1 = 0.2, and 0.2 / 0.05657 = 3.5355.
    expect(compareGroups(groups(30, 100, 10, 100), policy).zScore).toBeCloseTo(3.5355, 4);
  });

  it('rarely triggers by luck when the feature makes no difference', () => {
    // A small repeatable random generator, so this gives the same result on every run.
    let seed = 42;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const countErrors = (users: number): number => {
      let errors = 0;
      for (let i = 0; i < users; i++) if (random() < 0.05) errors += 1;
      return errors;
    };
    const runs = 5000;
    let gapAlone = 0;
    let rolledBack = 0;
    for (let i = 0; i < runs; i++) {
      const result = compareGroups(groups(countErrors(100), 100, countErrors(100), 100), policy);
      if (result.rateOn - result.rateOff >= 0.05) gapAlone += 1;
      if (result.shouldRollBack) rolledBack += 1;
    }
    expect(gapAlone / runs).toBeGreaterThan(0.03); // why the 5-point limit is not enough
    expect(rolledBack / runs).toBeLessThan(0.005);
  });
});

describe('explainRollback', () => {
  it('states the numbers in plain words', () => {
    const counts = groups(30, 100, 18, 900);
    expect(explainRollback(counts, compareGroups(counts, policy), policy)).toBe(
      '30.0% of users with the feature had errors (30 of 100), against 2.0% without it (18 of 900). ' +
        'The gap of 28.0 points reached the 5-point limit and is very unlikely to be luck (z-score 12.4).',
    );
  });
});
