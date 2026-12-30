import { createHmac } from 'node:crypto';
import type pg from 'pg';
import type { z } from 'zod';
import type { eventBatchSchema } from '../contracts.js';
import type { SdkKey } from './keys.js';

const KEEP_DAYS = 7;

export interface IngestResult {
  accepted: number;
  /** Already stored by an earlier attempt, so not counted again. */
  duplicates: number;
  rejected: { id: string; reason: 'UNKNOWN_FLAG' }[];
  /** Flags whose error rate may have changed. */
  flagsWithResults: string[];
}

export async function storeEvents(
  pool: pg.Pool,
  key: SdkKey,
  events: z.output<typeof eventBatchSchema>['events'],
  userSecret: string,
): Promise<IngestResult> {
  const flags = await pool.query<{ id: string; key: string }>(
    `SELECT f.id, f.key FROM flags f
       JOIN environments e ON e.project_id = f.project_id
      WHERE e.id = $1 AND f.key = ANY($2::text[]) AND (f.browser_visible OR $3 = 'server')`,
    [key.environmentId, [...new Set(events.map((event) => event.flagKey))], key.kind],
  );
  const idByKey = new Map(flags.rows.map((flag) => [flag.key, flag.id]));
  const known = events.filter((event) => idByKey.has(event.flagKey));
  const rejected = events
    .filter((event) => !idByKey.has(event.flagKey))
    .map((event) => ({ id: event.id, reason: 'UNKNOWN_FLAG' as const }));

  // The same user always gives the same hash, so we can count people without knowing who they are.
  const hashUser = (userId: string): Buffer =>
    createHmac('sha256', userSecret).update(`${key.environmentId}:${userId}`).digest();

  // One statement for the whole batch. The primary key makes repeated events do nothing, even when
  // two copies of a batch arrive at the same moment. A check in our code could not promise that.
  const stored = await pool.query<{ flagId: string; type: string }>(
    `INSERT INTO events (environment_id, event_id, flag_id, config_version, user_hash, type,
                         enabled, reason, source, occurred_at)
     SELECT $1, batch.*
       FROM (SELECT id, flag, version, hash, type, enabled, reason, $2, at
               FROM unnest($3::uuid[], $4::uuid[], $5::int[], $6::bytea[], $7::text[],
                           $8::boolean[], $9::text[], $10::timestamptz[])
                    AS e (id, flag, version, hash, type, enabled, reason, at)) AS batch
     ON CONFLICT DO NOTHING
     RETURNING flag_id AS "flagId", type`,
    [
      key.environmentId,
      key.kind,
      known.map((event) => event.id),
      known.map((event) => idByKey.get(event.flagKey)),
      known.map((event) => event.flagVersion),
      known.map((event) => hashUser(event.userId)),
      known.map((event) => event.type),
      known.map((event) => event.enabled),
      known.map((event) => (key.kind === 'server' ? (event.reason ?? null) : null)),
      known.map((event) => event.occurredAt),
    ],
  );
  const results = stored.rows.filter((event) => event.type !== 'exposure');
  return {
    accepted: stored.rows.length,
    duplicates: known.length - stored.rows.length,
    rejected,
    flagsWithResults: [...new Set(results.map((event) => event.flagId))],
  };
}

export async function deleteOldEvents(pool: pg.Pool): Promise<void> {
  await pool.query(`DELETE FROM events WHERE received_at < now() - make_interval(days => $1)`, [
    KEEP_DAYS,
  ]);
}
