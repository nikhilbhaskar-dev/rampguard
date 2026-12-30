import type { Request, RequestHandler, Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireUser, type SignedInUser } from '../auth/sessions.js';
import type { Role } from '../contracts.js';
import { AppError, notFound } from '../http/errors.js';

export interface ProjectAccess {
  id: string;
  name: string;
  isDemo: boolean;
  role: Role;
}

/**
 * view: read anything. release: switch flags and set percentages.
 * edit: also create flags and write rules. manage: also members and SDK keys.
 */
export type Permission = 'view' | 'release' | 'edit' | 'manage';

const permissionsByRole: Record<Role, readonly Permission[]> = {
  viewer: ['view'],
  editor: ['view', 'release', 'edit'],
  owner: ['view', 'release', 'edit', 'manage'],
};

export function requirePermission(
  user: SignedInUser,
  project: ProjectAccess,
  permission: Permission,
): void {
  // The public demo login is shared by strangers. Whatever its role, it can only view, and
  // release inside the demo project.
  const allowed = user.isDemo
    ? permission === 'view' || (permission === 'release' && project.isDemo)
    : permissionsByRole[project.role].includes(permission);
  if (!allowed) throw new AppError(403, 'NOT_ALLOWED', 'Your role does not allow this.');
}

/** Reads one URL parameter. A badly formed one cannot exist, so it is simply "not found". */
export function readParam<Value>(req: Request, name: string, schema: z.ZodType<Value>): Value {
  const result = schema.safeParse(req.params[name]);
  if (!result.success) throw notFound();
  return result.data;
}

export interface ProjectContext {
  req: Request;
  res: Response;
  user: SignedInUser;
  project: ProjectAccess;
}

export type ProjectRoute = (
  permission: Permission,
  handler: (context: ProjectContext) => Promise<void>,
) => RequestHandler;

/**
 * Every route under /projects/:projectId is built with this. The handler only receives a project
 * after the login, membership and role checks have passed, so no route can forget them.
 */
export function createProjectRoute(pool: pg.Pool): ProjectRoute {
  return (permission, handler) => async (req, res) => {
    const user = await requireUser(pool, req);
    const projectId = readParam(req, 'projectId', z.uuid());
    const result = await pool.query<ProjectAccess>(
      `SELECT p.id, p.name, p.is_demo AS "isDemo", m.role
         FROM projects p
         JOIN project_members m ON m.project_id = p.id
        WHERE p.id = $1 AND m.user_id = $2`,
      [projectId, user.id],
    );
    const project = result.rows[0];
    // The same answer whether the project is missing or just not yours.
    if (!project) throw notFound();
    requirePermission(user, project, permission);
    await handler({ req, res, user, project });
  };
}
