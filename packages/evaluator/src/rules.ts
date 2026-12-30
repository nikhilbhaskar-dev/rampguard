import type { AttributeValue, Condition, Rule, User } from './types.js';

function readAttribute(user: User, name: string): AttributeValue | undefined {
  if (name === 'id') return user.id === '' ? undefined : user.id;
  // hasOwn, so an attribute called "constructor" does not find JavaScript's built-in one.
  if (user.attributes === undefined || !Object.hasOwn(user.attributes, name)) return undefined;
  return user.attributes[name];
}

function matchesCondition(condition: Condition, user: User): boolean {
  const actual = readAttribute(user, condition.attribute);
  // Unknown is never a match, even for not_in: "not in India" needs a known country.
  if (actual === undefined) return false;

  switch (condition.operator) {
    case 'in':
      return condition.values.includes(actual);
    case 'not_in':
      return !condition.values.includes(actual);
    case 'contains':
      return typeof actual === 'string' && actual.includes(condition.value);
    case 'starts_with':
      return typeof actual === 'string' && actual.startsWith(condition.value);
    case 'ends_with':
      return typeof actual === 'string' && actual.endsWith(condition.value);
    case 'greater_than':
      return typeof actual === 'number' && actual > condition.value;
    case 'less_than':
      return typeof actual === 'number' && actual < condition.value;
    default:
      // An older SDK may receive an operator added later. Not matching is the safe answer.
      return false;
  }
}

export function matchesRule(rule: Rule, user: User): boolean {
  // [].every() is true, so without this check an empty rule would match everyone.
  return (
    rule.conditions.length > 0 &&
    rule.conditions.every((condition) => matchesCondition(condition, user))
  );
}
