import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { recordAudit } from '../audit/record.js';
import { requireUser } from '../auth/sessions.js';
import {
  addMemberSchema,
  changeRoleSchema,
  createProjectSchema,
  type Role,
} from '../contracts.js';
import { inTransaction, type Transaction } from '../db.js';
import { AppError, notFound } from '../http/errors.js';
import { readParam, type ProjectRoute } from './access.js';
import { createProject } from './create.js';

/** Locks the project first, so two owners cannot remove each other at the same moment. */
async function lockMemberRole(
  tx: Transaction,
  projectId: string,
  userId: string,
): Promise<Role> {
  await tx.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
  const result = await tx.query<{ role: Role }>(
    'SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2',
    [projectId, userId],
  );
  if (!result.rows[0]) throw notFound();
  return result.rows[0].role;
}

async function requireAnotherOwner(
  tx: Transaction,
  projectId: string,
  userId: string,
): Promise<void> {
  const others = await tx.query(
    `SELECT 1 FROM project_members
      WHERE project_id = $1 AND role = 'owner' AND user_id <> $2 LIMIT 1`,
    [projectId, userId],
  );
  if (others.rowCount === 0) {
    throw new AppError(409, 'LAST_OWNER', 'A project needs at least one owner.');
  }
}

export function projectRoutes(pool: pg.Pool, projectRoute: ProjectRoute): Router {
  const router = Router();

  router.get('/projects', async (req, res) => {
    const user = await requireUser(pool, req);
    const result = await pool.query(
      `SELECT p.id, p.name, p.is_demo AS "isDemo", m.role
         FROM project_members m
         JOIN projects p ON p.id = m.project_id
        WHERE m.user_id = $1
        ORDER BY p.created_at`,
      [user.id],
    );
    res.json({ projects: result.rows });
  });

  router.post('/projects', async (req, res) => {
    const user = await requireUser(pool, req);
    if (user.isDemo) {
      throw new AppError(403, 'NOT_ALLOWED', 'The demo account cannot create projects.');
    }
    const { name } = createProjectSchema.parse(req.body);
    const id = await inTransaction(pool, (tx) =>
      createProject(tx, { name, userId: user.id, role: 'owner', isDemo: false }),
    );
    const project = { id, name, isDemo: false, role: 'owner' };
    res.status(201).json({ project });
  });

  router.get(
    '/projects/:projectId',
    projectRoute('view', async ({ res, project }) => {
      const result = await pool.query(
        'SELECT id, key, revision FROM environments WHERE project_id = $1 ORDER BY key',
        [project.id],
      );
      res.json({ project, environments: result.rows });
    }),
  );

  router.get(
    '/projects/:projectId/members',
    projectRoute('view', async ({ res, project }) => {
      const result = await pool.query(
        `SELECT u.id AS "userId", u.name, u.email, m.role
           FROM project_members m
           JOIN users u ON u.id = m.user_id
          WHERE m.project_id = $1
          ORDER BY m.created_at`,
        [project.id],
      );
      res.json({ members: result.rows });
    }),
  );

  router.post(
    '/projects/:projectId/members',
    projectRoute('manage', async ({ req, res, user, project }) => {
      const { email, role } = addMemberSchema.parse(req.body);
      const member = await inTransaction(pool, async (tx) => {
        const found = await tx.query<{ id: string; name: string; isDemo: boolean }>(
          'SELECT id, name, is_demo AS "isDemo" FROM users WHERE lower(email) = $1',
          [email],
        );
        const person = found.rows[0];
        if (!person) {
          throw new AppError(404, 'USER_NOT_FOUND', 'Nobody with this email has an account.');
        }
        // The demo password is public, so adding it would open the project to everyone.
        if (person.isDemo) {
          throw new AppError(409, 'DEMO_USER', 'The demo account cannot join other projects.');
        }
        const added = await tx.query(
          `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING`,
          [project.id, person.id, role],
        );
        if (added.rowCount === 0) {
          throw new AppError(409, 'ALREADY_MEMBER', 'This person is already in the project.');
        }
        await recordAudit(tx, {
          projectId: project.id,
          actorUserId: user.id,
          action: 'member.add',
          targetType: 'member',
          targetId: person.id,
          oldValue: null,
          newValue: { name: person.name, role },
        });
        return { userId: person.id, name: person.name, email, role };
      });
      res.status(201).json({ member });
    }),
  );

  router.patch(
    '/projects/:projectId/members/:userId',
    projectRoute('manage', async ({ req, res, user, project }) => {
      const memberId = readParam(req, 'userId', z.uuid());
      const { role } = changeRoleSchema.parse(req.body);
      await inTransaction(pool, async (tx) => {
        const oldRole = await lockMemberRole(tx, project.id, memberId);
        if (oldRole === role) return;
        if (oldRole === 'owner') await requireAnotherOwner(tx, project.id, memberId);
        await tx.query(
          'UPDATE project_members SET role = $3 WHERE project_id = $1 AND user_id = $2',
          [project.id, memberId, role],
        );
        await recordAudit(tx, {
          projectId: project.id,
          actorUserId: user.id,
          action: 'member.change_role',
          targetType: 'member',
          targetId: memberId,
          oldValue: { role: oldRole },
          newValue: { role },
        });
      });
      res.json({ member: { userId: memberId, role } });
    }),
  );

  router.delete(
    '/projects/:projectId/members/:userId',
    projectRoute('manage', async ({ req, res, user, project }) => {
      const memberId = readParam(req, 'userId', z.uuid());
      await inTransaction(pool, async (tx) => {
        const role = await lockMemberRole(tx, project.id, memberId);
        if (role === 'owner') await requireAnotherOwner(tx, project.id, memberId);
        await tx.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [
          project.id,
          memberId,
        ]);
        await recordAudit(tx, {
          projectId: project.id,
          actorUserId: user.id,
          action: 'member.remove',
          targetType: 'member',
          targetId: memberId,
          oldValue: { role },
          newValue: null,
        });
      });
      res.status(204).end();
    }),
  );

  return router;
}
