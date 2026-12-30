import type { Transaction } from '../db.js';

export interface AuditEntry {
  projectId: string;
  environmentId?: string;
  /** null means Rampguard itself, such as an automatic rollback. */
  actorUserId: string | null;
  action:
    | 'project.create'
    | 'member.add'
    | 'member.change_role'
    | 'member.remove'
    | 'sdk_key.create'
    | 'sdk_key.revoke'
    | 'flag.create'
    | 'flag.update'
    | 'flag.archive'
    | 'flag.configure'
    | 'flag.change_policy'
    | 'flag.roll_back';
  targetType: 'project' | 'member' | 'sdk_key' | 'flag';
  targetId: string;
  oldValue: object | null;
  newValue: object | null;
}

/** Needs a transaction, so a change and its audit entry are saved together or not at all. */
export async function recordAudit(tx: Transaction, entry: AuditEntry): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log (project_id, environment_id, actor_type, actor_user_id, action,
                            target_type, target_id, old_value, new_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      entry.projectId,
      entry.environmentId ?? null,
      entry.actorUserId === null ? 'system' : 'user',
      entry.actorUserId,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.oldValue,
      entry.newValue,
    ],
  );
}
