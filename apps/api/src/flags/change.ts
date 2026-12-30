import type pg from 'pg';
import type { EnvironmentKey } from '../contracts.js';
import { inTransaction, type Transaction } from '../db.js';
import type { ChangeHub } from '../sdk/hub.js';

export interface FlagChange {
  tx: Transaction;
  environmentIds: string[];
  /** Raises the revision now and, once everything is committed, pushes the flags to SDKs. */
  tellSdks: () => Promise<void>;
}

/**
 * Every flag change goes through here. It locks the environments before anything is read, always
 * in the same order, so changes happen one at a time and cannot overwrite or deadlock each other.
 */
export async function changeFlags<Result>(
  pool: pg.Pool,
  hub: ChangeHub,
  projectId: string,
  only: EnvironmentKey | undefined,
  work: (change: FlagChange) => Promise<Result>,
): Promise<Result> {
  let toPublish: string[] = [];
  const result = await inTransaction(pool, async (tx) => {
    const locked = await tx.query<{ id: string }>(
      `SELECT id FROM environments
        WHERE project_id = $1 AND ($2::text IS NULL OR key = $2)
        ORDER BY id FOR UPDATE`,
      [projectId, only ?? null],
    );
    const environmentIds = locked.rows.map((row) => row.id);
    return work({
      tx,
      environmentIds,
      tellSdks: async () => {
        await tx.query('UPDATE environments SET revision = revision + 1 WHERE id = ANY($1::uuid[])', [
          environmentIds,
        ]);
        toPublish = environmentIds;
      },
    });
  });
  // Pushing before the commit could announce a change that is then undone.
  await hub.publish(toPublish);
  return result;
}
