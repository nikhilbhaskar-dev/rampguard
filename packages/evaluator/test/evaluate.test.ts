import { describe, expect, it } from 'vitest';
import { evaluate, getBucket, type FlagConfig, type Rule } from '../src/index.js';

const makeFlag = (overrides: Partial<FlagConfig> = {}): FlagConfig => ({
  key: 'new-checkout',
  salt: 'salt-1',
  enabled: true,
  rolloutBps: 0,
  rules: [],
  ...overrides,
});

const countryRule = (country: string, enabled: boolean): Rule => ({
  conditions: [{ attribute: 'country', operator: 'in', values: [country] }],
  enabled,
});

const indian = { id: 'u1', attributes: { country: 'IN' } };

describe('decision order', () => {
  it('uses the default when the flag does not exist', () => {
    expect(evaluate(undefined, indian)).toEqual({ enabled: false, reason: 'FLAG_NOT_FOUND' });
    expect(evaluate(undefined, indian, true)).toEqual({ enabled: true, reason: 'FLAG_NOT_FOUND' });
  });

  it('is off when switched off, whatever the rules, percentage or default say', () => {
    const flag = makeFlag({ enabled: false, rolloutBps: 10_000, rules: [countryRule('IN', true)] });
    expect(evaluate(flag, indian, true)).toEqual({ enabled: false, reason: 'FLAG_OFF' });
  });

  it('lets a rule turn the flag on at 0%', () => {
    const flag = makeFlag({ rules: [countryRule('IN', true)] });
    expect(evaluate(flag, indian)).toEqual({ enabled: true, reason: 'RULE_MATCH' });
  });

  it('lets a rule turn the flag off at 100%', () => {
    const flag = makeFlag({ rolloutBps: 10_000, rules: [countryRule('IN', false)] });
    expect(evaluate(flag, indian)).toEqual({ enabled: false, reason: 'RULE_MATCH' });
  });

  it('uses the first matching rule', () => {
    const rules = [countryRule('FR', true), countryRule('IN', false), countryRule('IN', true)];
    expect(evaluate(makeFlag({ rules }), indian).enabled).toBe(false);
  });

  it('falls through to the percentage when no rule matches', () => {
    const flag = makeFlag({ rolloutBps: 10_000, rules: [countryRule('FR', false)] });
    expect(evaluate(flag, indian)).toEqual({ enabled: true, reason: 'ROLLOUT' });
  });
});

describe('users without an ID', () => {
  it.each([undefined, ''])('are included only at 100%% (id: %j)', (id) => {
    expect(evaluate(makeFlag({ rolloutBps: 9_999 }), { id })).toEqual({
      enabled: false,
      reason: 'NO_USER_ID',
    });
    expect(evaluate(makeFlag({ rolloutBps: 10_000 }), { id })).toEqual({
      enabled: true,
      reason: 'NO_USER_ID',
    });
  });

  it('can still match rules', () => {
    const flag = makeFlag({ rules: [countryRule('IN', true)] });
    expect(evaluate(flag, { attributes: { country: 'IN' } }).enabled).toBe(true);
  });
});

describe('percentage cut-off', () => {
  it('includes a user only once the cut-off passes their bucket', () => {
    const bucket = getBucket('new-checkout', 'salt-1', 'u1');
    expect(evaluate(makeFlag({ rolloutBps: bucket }), { id: 'u1' }).enabled).toBe(false);
    expect(evaluate(makeFlag({ rolloutBps: bucket + 1 }), { id: 'u1' }).enabled).toBe(true);
  });

  it('is off if the percentage is corrupt', () => {
    expect(evaluate(makeFlag({ rolloutBps: Number.NaN }), { id: 'u1' }).enabled).toBe(false);
  });
});
