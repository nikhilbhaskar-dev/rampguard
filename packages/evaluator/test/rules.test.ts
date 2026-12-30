import { describe, expect, it } from 'vitest';
import type { AttributeValue, Condition, User } from '../src/index.js';
import { matchesRule } from '../src/rules.js';

const matches = (user: User, ...conditions: Condition[]): boolean =>
  matchesRule({ conditions, enabled: true }, user);

const withValue = (value: AttributeValue): User => ({ id: 'u1', attributes: { x: value } });

describe('operators', () => {
  it.each<[Condition, AttributeValue, boolean]>([
    [{ attribute: 'x', operator: 'in', values: ['IN', 'US'] }, 'IN', true],
    [{ attribute: 'x', operator: 'in', values: ['IN', 'US'] }, 'FR', false],
    [{ attribute: 'x', operator: 'in', values: ['IN'] }, 'in', false],
    [{ attribute: 'x', operator: 'in', values: [] }, 'IN', false],
    [{ attribute: 'x', operator: 'in', values: [true] }, true, true],
    [{ attribute: 'x', operator: 'in', values: ['1'] }, 1, false],
    [{ attribute: 'x', operator: 'not_in', values: ['IN'] }, 'FR', true],
    [{ attribute: 'x', operator: 'not_in', values: ['IN'] }, 'IN', false],
    [{ attribute: 'x', operator: 'contains', value: 'bc' }, 'abcd', true],
    [{ attribute: 'x', operator: 'contains', value: 'z' }, 'abcd', false],
    [{ attribute: 'x', operator: 'contains', value: '1' }, 123, false],
    [{ attribute: 'x', operator: 'starts_with', value: 'ab' }, 'abcd', true],
    [{ attribute: 'x', operator: 'starts_with', value: 'cd' }, 'abcd', false],
    [{ attribute: 'x', operator: 'ends_with', value: '@test.com' }, 'a@test.com', true],
    [{ attribute: 'x', operator: 'ends_with', value: '@test.com' }, 'a@test.com.evil', false],
    [{ attribute: 'x', operator: 'greater_than', value: 18 }, 19, true],
    [{ attribute: 'x', operator: 'greater_than', value: 18 }, 18, false],
    [{ attribute: 'x', operator: 'greater_than', value: 18 }, '19', false],
    [{ attribute: 'x', operator: 'less_than', value: 18 }, 17, true],
    [{ attribute: 'x', operator: 'less_than', value: 18 }, 18, false],
    [{ attribute: 'x', operator: 'less_than', value: 18 }, Number.NaN, false],
  ])('%j against %j is %s', (condition, value, expected) => {
    expect(matches(withValue(value), condition)).toBe(expected);
  });
});

describe('missing attributes', () => {
  it.each<Condition>([
    { attribute: 'country', operator: 'in', values: ['IN'] },
    { attribute: 'country', operator: 'not_in', values: ['IN'] },
    { attribute: 'country', operator: 'contains', value: '' },
    { attribute: 'country', operator: 'less_than', value: 5 },
  ])('never match: %j', (condition) => {
    expect(matches({ id: 'u1' }, condition)).toBe(false);
    expect(matches({ id: 'u1', attributes: {} }, condition)).toBe(false);
  });

  it("does not mistake JavaScript's built-in properties for attributes", () => {
    const condition: Condition = { attribute: 'constructor', operator: 'not_in', values: ['x'] };
    expect(matches({ attributes: {} }, condition)).toBe(false);
  });
});

describe('user ID', () => {
  const isTester: Condition = { attribute: 'id', operator: 'in', values: ['u1'] };

  it('can be targeted', () => {
    expect(matches({ id: 'u1' }, isTester)).toBe(true);
    expect(matches({ id: 'u2' }, isTester)).toBe(false);
  });

  it('cannot be overridden by an attribute named id', () => {
    expect(matches({ id: 'u2', attributes: { id: 'u1' } }, isTester)).toBe(false);
  });

  it('counts as missing when empty', () => {
    expect(matches({ id: '' }, { attribute: 'id', operator: 'not_in', values: ['u1'] })).toBe(false);
  });
});

describe('rules', () => {
  const indian: Condition = { attribute: 'country', operator: 'in', values: ['IN'] };
  const adult: Condition = { attribute: 'age', operator: 'greater_than', value: 17 };

  it('need every condition to be true', () => {
    expect(matches({ attributes: { country: 'IN', age: 20 } }, indian, adult)).toBe(true);
    expect(matches({ attributes: { country: 'IN', age: 10 } }, indian, adult)).toBe(false);
    expect(matches({ attributes: { country: 'FR', age: 20 } }, indian, adult)).toBe(false);
  });

  it('with no conditions match nobody', () => {
    expect(matches({ id: 'u1' })).toBe(false);
  });

  it('do not match an operator this version does not know', () => {
    const future = { attribute: 'x', operator: 'regex', value: '.*' } as unknown as Condition;
    expect(matches(withValue('abc'), future)).toBe(false);
  });
});
