import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { recordAudit } from '../audit/record.js';
import { createKeySchema, environmentKeySchema } from '../contracts.js';
import { inTransaction } from '../db.js';
import { notFound } from '../http/errors.js';
import type { ChangeHub } from '../sdk/hub.js';
import { createToken, hashToken } from '../tokens.js';
import { readParam, type ProjectRoute } from './access.js';

const prefixes = { server: 'rg_srv_', browser: 'rg_web_' };

export function keyRoutes(pool: pg.Pool, projectRoute: ProjectRoute, hub: ChangeHub): Router {
  const router = Router();
  const path = '/projects/:projectId/environments/:env/keys';

  router.get(
    path,
    projectRoute('manage', async ({ req, res, project }) => {
      const environment = readParam(req, 'env', environmentKeySchema);
      const result = await pool.query(
        `SELECT k.id, k.name, k.kind, k.key_hint AS "keyHint", k.created_at AS "createdAt",
                k.revoked_at AS "revokedAt"
           FROM sdk_keys k
           JOIN environments e ON e.id = k.environment_id
          WHERE e.project_id = $1 AND e.key = $2
          ORDER BY k.created_at`,
        [project.id, environment],
      );
      res.json({ keys: result.rows });
    }),
  );

  router.post(
    path,
    projectRoute('manage', async ({ req, res, user, project }) => {
      const environment = readParam(req, 'env', environmentKeySchema);
      const { name, kind } = createKeySchema.parse(req.body);
      const secret = createToken(prefixes[kind]);
      const keyHint = secret.slice(-4);
      const key = await inTransaction(pool, async (tx) => {
        const created = await tx.query<{ id: string; environmentId: string }>(
          `INSERT INTO sdk_keys (environment_id, kind, name, key_hash, key_hint, created_by)
           SELECT id, $3, $4, $5, $6, $7 FROM environments WHERE project_id = $1 AND key = $2
           RETURNING id, environment_id AS "environmentId"`,
          [project.id, environment, kind, name, hashToken(secret), keyHint, user.id],
        );
        const row = created.rows[0];
        if (!row) throw notFound();
        await recordAudit(tx, {
          projectId: project.id,
          environmentId: row.environmentId,
          actorUserId: user.id,
          action: 'sdk_key.create',
          targetType: 'sdk_key',
          targetId: row.id,
          oldValue: null,
          newValue: { name, kind },
        });
        return { id: row.id, name, kind, keyHint };
      });
      // The only time the full key leaves the server.
      res.status(201).json({ key, secret });
    }),
  );

  router.delete(
    `${path}/:keyId`,
    projectRoute('manage', async ({ req, res, user, project }) => {
      const environment = readParam(req, 'env', environmentKeySchema);
      const keyId = readParam(req, 'keyId', z.uuid());
      await inTransaction(pool, async (tx) => {
        const revoked = await tx.query<{ name: string; kind: string; environmentId: string }>(
          `UPDATE sdk_keys k SET revoked_at = now()
             FROM environments e
            WHERE k.id = $1 AND k.revoked_at IS NULL
              AND e.id = k.environment_id AND e.project_id = $2 AND e.key = $3
           RETURNING k.name, k.kind, e.id AS "environmentId"`,
          [keyId, project.id, environment],
        );
        const row = revoked.rows[0];
        if (!row) throw notFound();
        await recordAudit(tx, {
          projectId: project.id,
          environmentId: row.environmentId,
          actorUserId: user.id,
          action: 'sdk_key.revoke',
          targetType: 'sdk_key',
          targetId: keyId,
          oldValue: { name: row.name, kind: row.kind, revoked: false },
          newValue: { name: row.name, kind: row.kind, revoked: true },
        });
      });
      hub.closeKey(keyId);
      res.status(204).end();
    }),
  );

  return router;
}
