import { Router } from 'express';
import type pg from 'pg';
import { auditQuerySchema } from '../contracts.js';
import type { ProjectRoute } from '../projects/access.js';

export function auditRoutes(pool: pg.Pool, projectRoute: ProjectRoute): Router {
  const router = Router();

  router.get(
    '/projects/:projectId/audit-log',
    projectRoute('view', async ({ req, res, project }) => {
      const { before, limit } = auditQuerySchema.parse(req.query);
      // Pages start from the last ID seen, not a page number, so new entries never shift a page.
      const result = await pool.query<{ id: string }>(
        `SELECT a.id, a.action, a.target_type AS "targetType", a.target_id AS "targetId",
                a.old_value AS "oldValue", a.new_value AS "newValue", a.created_at AS "createdAt",
                e.key AS environment, a.actor_type AS "actorType", u.name AS "actorName"
           FROM audit_log a
           LEFT JOIN environments e ON e.id = a.environment_id
           LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE a.project_id = $1 AND ($2::bigint IS NULL OR a.id < $2)
          ORDER BY a.id DESC
          LIMIT $3`,
        [project.id, before ?? null, limit + 1],
      );
      const entries = result.rows.slice(0, limit);
      const hasMore = result.rows.length > limit;
      res.json({ entries, nextBefore: hasMore ? entries.at(-1)?.id : null });
    }),
  );

  return router;
}
