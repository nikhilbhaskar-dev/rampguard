/** The rollback decision as plain arithmetic, with no database, so every case can be tested. */

export interface RollbackPolicy {
  enabled: boolean;
  windowMinutes: number;
  minUsersPerGroup: number;
  /** How much worse the error rate may get, in basis points. 5 percentage points is 500. */
  minIncreaseBps: number;
}

/** Users, not requests: one user retrying 500 times still counts once. */
export interface GroupCounts {
  usersOn: number;
  errorsOn: number;
  usersOff: number;
  errorsOff: number;
}

export interface Comparison {
  rateOn: number;
  rateOff: number;
  /** The gap divided by how much it would normally wobble. 0 when nothing can be compared. */
  zScore: number;
  hasEnoughUsers: boolean;
  shouldRollBack: boolean;
}

/** About 1 chance in 700 of happening by luck in a single check. */
export const MIN_Z_SCORE = 3;

const divide = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);

export function compareGroups(counts: GroupCounts, policy: RollbackPolicy): Comparison {
  const { usersOn, errorsOn, usersOff, errorsOff } = counts;
  const rateOn = divide(errorsOn, usersOn);
  const rateOff = divide(errorsOff, usersOff);

  // Two-proportion z-test. If the feature made no difference, both groups would share this rate,
  // and the gap between them would typically be about the size of `wobble`.
  const sharedRate = divide(errorsOn + errorsOff, usersOn + usersOff);
  const wobble = Math.sqrt(
    sharedRate * (1 - sharedRate) * (divide(1, usersOn) + divide(1, usersOff)),
  );
  const canCompare = usersOn > 0 && usersOff > 0;
  const zScore = canCompare ? divide(rateOn - rateOff, wobble) : 0;

  const hasEnoughUsers = Math.min(usersOn, usersOff) >= policy.minUsersPerGroup;
  // Compared in whole basis points, because 0.1 - 0.05 is not exactly 0.05 in floating point.
  const increaseBps = Math.round((rateOn - rateOff) * 10_000);
  const shouldRollBack =
    policy.enabled &&
    hasEnoughUsers &&
    increaseBps >= policy.minIncreaseBps &&
    zScore >= MIN_Z_SCORE;
  return { rateOn, rateOff, zScore, hasEnoughUsers, shouldRollBack };
}

const percent = (rate: number): string => `${(rate * 100).toFixed(1)}%`;

/** The sentence kept with the rollback, written for someone reading it months later. */
export function explainRollback(
  counts: GroupCounts,
  comparison: Comparison,
  policy: RollbackPolicy,
): string {
  const { usersOn, errorsOn, usersOff, errorsOff } = counts;
  const gap = ((comparison.rateOn - comparison.rateOff) * 100).toFixed(1);
  return (
    `${percent(comparison.rateOn)} of users with the feature had errors ` +
    `(${String(errorsOn)} of ${String(usersOn)}), against ${percent(comparison.rateOff)} without it ` +
    `(${String(errorsOff)} of ${String(usersOff)}). The gap of ${gap} points reached the ` +
    `${String(policy.minIncreaseBps / 100)}-point limit and is very unlikely to be luck ` +
    `(z-score ${comparison.zScore.toFixed(1)}).`
  );
}
