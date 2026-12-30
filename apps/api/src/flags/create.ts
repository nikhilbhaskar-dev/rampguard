import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { recordAudit } from '../audit/record.js';
import type { createFlagSchema } from '../contracts.js';
import type { Transaction } from '../db.js';

/** Adds a flag, switched off at 0% everywhere. Returns false if its key was ever used before. */
export async function createFlag(
  tx: Transaction,
  projectId: string,
  userId: string,
  flag: z.output<typeof createFlagSchema>,
): Promise<boolean> {
  const salt = randomBytes(16).toString('hex');
  const created = await tx.query<{ id: string }>(
    `INSERT INTO flags (project_id, key, name, description, browser_visible, salt, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING RETURNING id`,
    [projectId, flag.key, flag.name, flag.description, flag.browserVisible, salt, userId],
  );
  const flagId = created.rows[0]?.id;
  if (flagId === undefined) return false;
  await tx.query(
    `INSERT INTO flag_configs (flag_id, environment_id, project_id, updated_by)
     SELECT $1, id, project_id, $2 FROM environments WHERE project_id = $3`,
    [flagId, userId, projectId],
  );
  await tx.query(
    `INSERT INTO rollback_policies (flag_id, environment_id)
     SELECT flag_id, environment_id FROM flag_configs WHERE flag_id = $1`,
    [flagId],
  );
  await recordAudit(tx, {
    projectId,
    actorUserId: userId,
    action: 'flag.create',
    targetType: 'flag',
    targetId: flag.key,
    oldValue: null,
    newValue: flag,
  });
  return true;
}
