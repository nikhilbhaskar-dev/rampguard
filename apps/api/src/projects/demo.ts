import type { Transaction } from '../db.js';

/** Easier to trigger than the normal policy, so a visitor sees a rollback within a minute. */
export async function useDemoPolicies(tx: Transaction, projectId: string): Promise<void> {
  await tx.query(
    `UPDATE rollback_policies p
        SET enabled = true, window_minutes = 5, min_users_per_group = 50, min_increase_bps = 500
       FROM flags f WHERE f.id = p.flag_id AND f.project_id = $1`,
    [projectId],
  );
}
