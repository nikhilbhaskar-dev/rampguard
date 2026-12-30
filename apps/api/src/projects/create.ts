import { recordAudit } from '../audit/record.js';
import type { Role } from '../contracts.js';
import type { Transaction } from '../db.js';

export async function createProject(
  tx: Transaction,
  options: { name: string; userId: string; role: Role; isDemo: boolean },
): Promise<string> {
  const created = await tx.query<{ id: string }>(
    'INSERT INTO projects (name, created_by, is_demo) VALUES ($1, $2, $3) RETURNING id',
    [options.name, options.userId, options.isDemo],
  );
  const projectId = created.rows[0]?.id;
  if (projectId === undefined) throw new Error('Project insert returned no row');
  await tx.query('INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)', [
    projectId,
    options.userId,
    options.role,
  ]);
  await tx.query(
    `INSERT INTO environments (project_id, key) VALUES ($1, 'development'), ($1, 'production')`,
    [projectId],
  );
  await recordAudit(tx, {
    projectId,
    actorUserId: options.userId,
    action: 'project.create',
    targetType: 'project',
    targetId: projectId,
    oldValue: null,
    newValue: { name: options.name },
  });
  return projectId;
}
