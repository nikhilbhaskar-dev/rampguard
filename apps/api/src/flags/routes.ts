import { isDeepStrictEqual } from 'node:util';
import { Router } from 'express';
import type pg from 'pg';
import { recordAudit } from '../audit/record.js';
import {
  createFlagSchema,
  environmentKeySchema,
  flagKeySchema,
  updateFlagConfigSchema,
  updateFlagSchema,
  type EnvironmentKey,
  type Flag,
} from '../contracts.js';
import type { Queryable } from '../db.js';
import { AppError, notFound } from '../http/errors.js';
import { readParam, requirePermission, type ProjectRoute } from '../projects/access.js';
import { useDemoPolicies } from '../projects/demo.js';
import type { ChangeHub } from '../sdk/hub.js';
import { changeFlags } from './change.js';
import { createFlag } from './create.js';
import { saveSettings } from './settings.js';

async function findFlags(db: Queryable, projectId: string, flagKey?: string): Promise<Flag[]> {
  const result = await db.query<Flag>(
    `SELECT f.key, f.name, f.description, f.browser_visible AS "browserVisible",
            f.created_at AS "createdAt",
            json_object_agg(e.key, json_build_object(
              'enabled', c.enabled, 'rolloutBps', c.rollout_bps, 'rules', c.rules,
              'version', c.version, 'updatedAt', c.updated_at,
              'policy', json_build_object(
                'enabled', p.enabled, 'windowMinutes', p.window_minutes,
                'minUsersPerGroup', p.min_users_per_group, 'minIncreaseBps', p.min_increase_bps
              ),
              'rolledBackAt', r.created_at
            )) AS environments
       FROM flags f
       JOIN flag_configs c ON c.flag_id = f.id
       JOIN environments e ON e.id = c.environment_id
       JOIN rollback_policies p ON p.flag_id = c.flag_id AND p.environment_id = c.environment_id
       -- A rollback creates the next version, so it is current only until someone changes the flag.
       LEFT JOIN rollbacks r ON r.flag_id = c.flag_id AND r.environment_id = c.environment_id
                            AND r.config_version = c.version - 1
      WHERE f.project_id = $1 AND f.archived_at IS NULL AND ($2::text IS NULL OR f.key = $2)
      GROUP BY f.id
      ORDER BY f.created_at DESC`,
    [projectId, flagKey ?? null],
  );
  return result.rows;
}

async function getFlag(db: Queryable, projectId: string, flagKey: string): Promise<Flag> {
  const [flag] = await findFlags(db, projectId, flagKey);
  if (!flag) throw notFound();
  return flag;
}

export function flagRoutes(pool: pg.Pool, projectRoute: ProjectRoute, hub: ChangeHub): Router {
  const router = Router();

  router.get(
    '/projects/:projectId/flags',
    projectRoute('view', async ({ res, project }) => {
      res.json({ flags: await findFlags(pool, project.id) });
    }),
  );

  router.get(
    '/projects/:projectId/flags/:flagKey',
    projectRoute('view', async ({ req, res, project }) => {
      const flagKey = readParam(req, 'flagKey', flagKeySchema);
      res.json({ flag: await getFlag(pool, project.id, flagKey) });
    }),
  );

  router.post(
    '/projects/:projectId/flags',
    projectRoute('edit', async ({ req, res, user, project }) => {
      const body = createFlagSchema.parse(req.body);
      const flag = await changeFlags(pool, hub, project.id, undefined, async (change) => {
        if (!(await createFlag(change.tx, project.id, user.id, body))) {
          throw new AppError(409, 'FLAG_KEY_TAKEN', 'This key is used by a current or archived flag.');
        }
        await change.tellSdks();
        return getFlag(change.tx, project.id, body.key);
      });
      res.status(201).json({ flag });
    }),
  );

  router.patch(
    '/projects/:projectId/flags/:flagKey',
    projectRoute('edit', async ({ req, res, user, project }) => {
      const flagKey = readParam(req, 'flagKey', flagKeySchema);
      const changes = updateFlagSchema.parse(req.body);
      const flag = await changeFlags(pool, hub, project.id, undefined, async ({ tx, tellSdks }) => {
        const current = await getFlag(tx, project.id, flagKey);
        const oldValue = {
          name: current.name,
          description: current.description,
          browserVisible: current.browserVisible,
        };
        const newValue = {
          name: changes.name ?? oldValue.name,
          description: changes.description ?? oldValue.description,
          browserVisible: changes.browserVisible ?? oldValue.browserVisible,
        };
        if (isDeepStrictEqual(oldValue, newValue)) return current;

        await tx.query(
          `UPDATE flags SET name = $3, description = $4, browser_visible = $5
            WHERE project_id = $1 AND key = $2`,
          [project.id, flagKey, newValue.name, newValue.description, newValue.browserVisible],
        );
        // SDKs never see names or descriptions, so only visibility matters to them.
        if (oldValue.browserVisible !== newValue.browserVisible) {
          await tellSdks();
        }
        await recordAudit(tx, {
          projectId: project.id,
          actorUserId: user.id,
          action: 'flag.update',
          targetType: 'flag',
          targetId: flagKey,
          oldValue,
          newValue,
        });
        return { ...current, ...newValue };
      });
      res.json({ flag });
    }),
  );

  router.post(
    '/projects/:projectId/flags/:flagKey/archive',
    projectRoute('edit', async ({ req, res, user, project }) => {
      const flagKey = readParam(req, 'flagKey', flagKeySchema);
      await changeFlags(pool, hub, project.id, undefined, async ({ tx, tellSdks }) => {
        const archived = await tx.query(
          `UPDATE flags SET archived_at = now()
            WHERE project_id = $1 AND key = $2 AND archived_at IS NULL`,
          [project.id, flagKey],
        );
        if (archived.rowCount === 0) throw notFound();
        await tellSdks();
        await recordAudit(tx, {
          projectId: project.id,
          actorUserId: user.id,
          action: 'flag.archive',
          targetType: 'flag',
          targetId: flagKey,
          oldValue: { archived: false },
          newValue: { archived: true },
        });
      });
      res.status(204).end();
    }),
  );

  router.patch(
    '/projects/:projectId/flags/:flagKey/environments/:env',
    projectRoute('release', async ({ req, res, user, project }) => {
      const flagKey = readParam(req, 'flagKey', flagKeySchema);
      const environment = readParam(req, 'env', environmentKeySchema);
      const body = updateFlagConfigSchema.parse(req.body);
      if (body.rules !== undefined) requirePermission(user, project, 'edit');

      const flag = await changeFlags(pool, hub, project.id, environment, async (change) => {
        const { tx } = change;
        const [environmentId] = change.environmentIds;
        const current = await getFlag(tx, project.id, flagKey);
        if (environmentId === undefined) throw notFound();

        const settings = current.environments[environment];
        if (settings.version !== body.expectedVersion) {
          throw new AppError(409, 'VERSION_CONFLICT', 'This flag changed since you opened it.');
        }
        const target = { projectId: project.id, environmentId, flagKey, userId: user.id };
        await saveSettings(change, target, settings, body);
        return getFlag(tx, project.id, flagKey);
      });
      res.json({ flag });
    }),
  );

  /** Puts the shared demo back to its starting point: every flag off, with the demo policy. */
  router.post(
    '/projects/:projectId/demo-reset',
    projectRoute('release', async ({ res, user, project }) => {
      if (!project.isDemo) throw notFound();
      await changeFlags(pool, hub, project.id, undefined, async (change) => {
        const { tx } = change;
        const environments = await tx.query<{ id: string; key: EnvironmentKey }>(
          'SELECT id, key FROM environments WHERE project_id = $1',
          [project.id],
        );
        for (const flag of await findFlags(tx, project.id)) {
          for (const { id, key } of environments.rows) {
            const target = {
              projectId: project.id,
              environmentId: id,
              flagKey: flag.key,
              userId: user.id,
            };
            const start = { enabled: false, rolloutBps: 0, rules: [] };
            await saveSettings(change, target, flag.environments[key], start);
          }
        }
        await useDemoPolicies(tx, project.id);
      });
      res.status(204).end();
    }),
  );

  return router;
}
