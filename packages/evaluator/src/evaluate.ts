import { BUCKET_COUNT, getBucket } from './bucket.js';
import { matchesRule } from './rules.js';
import type { Decision, FlagConfig, User } from './types.js';

/** Decides whether a flag is on for a user. The first step that applies gives the answer. */
export function evaluate(
  flag: FlagConfig | undefined,
  user: User,
  defaultValue = false,
): Decision {
  if (flag === undefined) return { enabled: defaultValue, reason: 'FLAG_NOT_FOUND' };
  if (!flag.enabled) return { enabled: false, reason: 'FLAG_OFF' };

  const rule = flag.rules.find((candidate) => matchesRule(candidate, user));
  if (rule !== undefined) return { enabled: rule.enabled, reason: 'RULE_MATCH' };

  // Without an ID there is no stable bucket, so only a full rollout can include this user.
  if (user.id === undefined || user.id === '') {
    return { enabled: flag.rolloutBps >= BUCKET_COUNT, reason: 'NO_USER_ID' };
  }

  // Raising rolloutBps only moves this cut-off up, so nobody already included drops out.
  const bucket = getBucket(flag.key, flag.salt, user.id);
  return { enabled: bucket < flag.rolloutBps, reason: 'ROLLOUT' };
}
