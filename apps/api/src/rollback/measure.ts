import type { Queryable } from '../db.js';
import type { GroupCounts } from './decide.js';

/**
 * Counts users and users with errors, with and without the feature, for one version of a flag.
 * The checker and the dashboard both use this, so people see exactly the numbers that decide.
 *
 * Only users placed by the percentage rollout count. Users forced on by a rule, such as internal
 * testers, are not a random sample. Browser events are left out because anyone could fake them.
 */
export async function measureGroups(
  db: Queryable,
  flag: { flagId: string; environmentId: string; version: number },
  windowMinutes: number,
): Promise<GroupCounts> {
  const result = await db.query<GroupCounts>(
    `WITH users AS (
       SELECT user_hash, enabled, bool_or(type = 'error') AS had_error
         FROM events
        WHERE flag_id = $1 AND environment_id = $2 AND config_version = $3
          AND received_at > now() - make_interval(mins => $4)
          AND source = 'server' AND reason = 'ROLLOUT' AND type IN ('success', 'error')
        GROUP BY user_hash, enabled
     )
     SELECT count(*) FILTER (WHERE enabled)::int                   AS "usersOn",
            count(*) FILTER (WHERE enabled AND had_error)::int     AS "errorsOn",
            count(*) FILTER (WHERE NOT enabled)::int               AS "usersOff",
            count(*) FILTER (WHERE NOT enabled AND had_error)::int AS "errorsOff"
       FROM users`,
    [flag.flagId, flag.environmentId, flag.version, windowMinutes],
  );
  const counts = result.rows[0];
  if (!counts) throw new Error('Counting returned no row');
  return counts;
}
