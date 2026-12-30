import type { FlagSnapshot } from '@rampguard/evaluator';
import type { Queryable } from '../db.js';

/**
 * Reads the flags and their revision in one statement, so they always belong together.
 * Two statements could return old flags labelled with a new revision.
 */
export async function loadSnapshot(
  db: Queryable,
  environmentId: string,
  options: { onlyBrowserVisible: boolean },
): Promise<FlagSnapshot> {
  const result = await db.query<{ revision: number; flags: FlagSnapshot['flags'] }>(
    `SELECT e.revision,
            coalesce(
              json_agg(json_build_object(
                'key', f.key, 'salt', f.salt, 'enabled', c.enabled,
                'rolloutBps', c.rollout_bps, 'rules', c.rules, 'version', c.version
              ) ORDER BY f.key) FILTER (WHERE f.id IS NOT NULL),
              '[]'
            ) AS flags
       FROM environments e
       LEFT JOIN flag_configs c ON c.environment_id = e.id
       LEFT JOIN flags f ON f.id = c.flag_id AND f.archived_at IS NULL
                        AND (f.browser_visible OR NOT $2)
      WHERE e.id = $1
      GROUP BY e.id`,
    [environmentId, options.onlyBrowserVisible],
  );
  const snapshot = result.rows[0];
  if (!snapshot) throw new Error('Environment not found');
  return snapshot;
}
