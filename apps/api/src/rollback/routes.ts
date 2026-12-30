import { isDeepStrictEqual } from 'node:util';
import { Router, type Request } from 'express';
import type pg from 'pg';
import { recordAudit } from '../audit/record.js';
import {
  environmentKeySchema,
  flagKeySchema,
  metricsQuerySchema,
  rollbackPolicySchema,
  type Metrics,
  type RollbackRecord,
} from '../contracts.js';
import { inTransaction, type Queryable } from '../db.js';
import { notFound } from '../http/errors.js';
import { readParam, type ProjectRoute } from '../projects/access.js';
import type { RollbackChecker } from './checker.js';
import { compareGroups, type RollbackPolicy } from './decide.js';
import { measureGroups } from './measure.js';

interface FoundConfig {
  flagId: string;
  environmentId: string;
  version: number;
  policy: RollbackPolicy;
}

/** Finds the flag and environment named in the URL, but only inside the given project. */
async function findConfig(
  db: Queryable,
  req: Request,
  projectId: string,
  lock = false,
): Promise<FoundConfig> {
  const result = await db.query<FoundConfig>(
    `SELECT c.flag_id AS "flagId", c.environment_id AS "environmentId", c.version,
            json_build_object(
              'enabled', p.enabled, 'windowMinutes', p.window_minutes,
              'minUsersPerGroup', p.min_users_per_group, 'minIncreaseBps', p.min_increase_bps
            ) AS policy
       FROM flags f
       JOIN flag_configs c ON c.flag_id = f.id
       JOIN environments e ON e.id = c.environment_id
       JOIN rollback_policies p ON p.flag_id = c.flag_id AND p.environment_id = c.environment_id
      WHERE f.project_id = $1 AND f.key = $2 AND e.key = $3 AND f.archived_at IS NULL
      ${lock ? 'FOR UPDATE OF p' : ''}`,
    [
      projectId,
      readParam(req, 'flagKey', flagKeySchema),
      readParam(req, 'env', environmentKeySchema),
    ],
  );
  if (!result.rows[0]) throw notFound();
  return result.rows[0];
}

export function rollbackRoutes(
  pool: pg.Pool,
  projectRoute: ProjectRoute,
  checker: RollbackChecker,
): Router {
  const router = Router();
  const base = '/projects/:projectId/flags/:flagKey/environments/:env';

  router.get(
    `${base}/metrics`,
    projectRoute('view', async ({ req, res, project }) => {
      const { minutes } = metricsQuerySchema.parse(req.query);
      const config = await findConfig(pool, req, project.id);
      const { flagId, environmentId, version, policy } = config;
      const bucketSeconds = Math.max(5, minutes); // always about 60 points on the chart

      const [counts, series, reach, browser] = await Promise.all([
        measureGroups(pool, config, policy.windowMinutes),
        // Unlike the comparison, the chart covers every version, so it shows before and after a
        // change. Users of a switched-off flag count as "without".
        pool.query<Metrics['series'][number]>(
          `WITH users AS (
             SELECT date_bin(make_interval(secs => $4), received_at, 'epoch') AS at,
                    user_hash, enabled, bool_or(type = 'error') AS had_error
               FROM events
              WHERE flag_id = $1 AND environment_id = $2
                AND received_at > now() - make_interval(mins => $3)
                AND source = 'server' AND reason IN ('ROLLOUT', 'FLAG_OFF')
                AND type IN ('success', 'error')
              GROUP BY at, user_hash, enabled
           )
           SELECT at,
                  count(*) FILTER (WHERE enabled)::int                   AS "usersOn",
                  count(*) FILTER (WHERE enabled AND had_error)::int     AS "errorsOn",
                  count(*) FILTER (WHERE NOT enabled)::int               AS "usersOff",
                  count(*) FILTER (WHERE NOT enabled AND had_error)::int AS "errorsOff"
             FROM users GROUP BY at ORDER BY at`,
          [flagId, environmentId, minutes, bucketSeconds],
        ),
        pool.query<Metrics['reach']>(
          `SELECT count(DISTINCT user_hash) FILTER (WHERE enabled)::int AS "on",
                  count(DISTINCT user_hash)::int                        AS total
             FROM events
            WHERE flag_id = $1 AND environment_id = $2 AND config_version = $3
              AND received_at > now() - make_interval(mins => $4)`,
          [flagId, environmentId, version, policy.windowMinutes],
        ),
        pool.query<Metrics['browser']>(
          `SELECT count(DISTINCT user_hash)::int AS users,
                  count(DISTINCT user_hash) FILTER (WHERE type = 'error')::int AS "withErrors"
             FROM events
            WHERE flag_id = $1 AND environment_id = $2 AND config_version = $3 AND enabled
              AND received_at > now() - make_interval(mins => $4) AND source = 'browser'`,
          [flagId, environmentId, version, policy.windowMinutes],
        ),
      ]);
      const { rateOn, rateOff, zScore, hasEnoughUsers } = compareGroups(counts, policy);
      res.json({
        now: new Date().toISOString(),
        bucketSeconds,
        comparison: { ...counts, rateOn, rateOff, zScore, hasEnoughUsers },
        reach: reach.rows[0] ?? { on: 0, total: 0 },
        browser: browser.rows[0] ?? { users: 0, withErrors: 0 },
        series: series.rows,
      } satisfies Metrics);
    }),
  );

  router.get(
    `${base}/rollbacks`,
    projectRoute('view', async ({ req, res, project }) => {
      const { flagId, environmentId } = await findConfig(pool, req, project.id);
      const result = await pool.query<RollbackRecord>(
        `SELECT id, reason, config_version AS "configVersion", created_at AS "createdAt",
                users_on AS "usersOn", errors_on AS "errorsOn",
                users_off AS "usersOff", errors_off AS "errorsOff", z_score AS "zScore"
           FROM rollbacks WHERE flag_id = $1 AND environment_id = $2
          ORDER BY created_at DESC LIMIT 20`,
        [flagId, environmentId],
      );
      res.json({ rollbacks: result.rows });
    }),
  );

  router.put(
    `${base}/rollback-policy`,
    projectRoute('edit', async ({ req, res, user, project }) => {
      const policy = rollbackPolicySchema.parse(req.body);
      const config = await inTransaction(pool, async (tx) => {
        const found = await findConfig(tx, req, project.id, true);
        if (isDeepStrictEqual(found.policy, policy)) return found;
        await tx.query(
          `UPDATE rollback_policies
              SET enabled = $3, window_minutes = $4, min_users_per_group = $5,
                  min_increase_bps = $6, updated_at = now()
            WHERE flag_id = $1 AND environment_id = $2`,
          [
            found.flagId,
            found.environmentId,
            policy.enabled,
            policy.windowMinutes,
            policy.minUsersPerGroup,
            policy.minIncreaseBps,
          ],
        );
        await recordAudit(tx, {
          projectId: project.id,
          environmentId: found.environmentId,
          actorUserId: user.id,
          action: 'flag.change_policy',
          targetType: 'flag',
          targetId: String(req.params['flagKey']),
          oldValue: found.policy,
          newValue: policy,
        });
        return found;
      });
      checker.noteResults(config); // stricter limits may already be broken
      res.json({ policy });
    }),
  );

  return router;
}
