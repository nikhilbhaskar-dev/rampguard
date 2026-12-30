import { describe, expect, it } from 'vitest';
import { formatValues, parseValues } from '../src/rule-values.js';

describe('rule values', () => {
  it('reads types, and keeps quoted values as text', () => {
    expect(parseValues(' IN, 5 ,true,"5","true", ,x y', 'country')).toEqual([
      'IN',
      5,
      true,
      '5',
      'true',
      'x y',
    ]);
  });

  it('always treats user IDs as text', () => {
    expect(parseValues('42, u_7', 'id')).toEqual(['42', 'u_7']);
  });

  it.each([
    ['country', ['IN', 'US']],
    ['level', [5, '5', true, 'true', 'plain']],
    ['id', ['42', 'u_7']],
  ])('survives being shown and saved again (%s)', (attribute, values) => {
    expect(parseValues(formatValues(values, attribute), attribute)).toEqual(values);
  });
});
