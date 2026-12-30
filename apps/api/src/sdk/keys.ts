import type { Request } from 'express';
import type { Queryable } from '../db.js';
import { AppError } from '../http/errors.js';
import { hashToken } from '../tokens.js';

export interface SdkKey {
  id: string;
  kind: 'server' | 'browser';
  environmentId: string;
}

/** The key alone decides the environment, so a client can never ask for someone else's. */
export async function requireSdkKey(db: Queryable, req: Request): Promise<SdkKey> {
  const secret = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')?.[1];
  if (secret !== undefined) {
    const result = await db.query<SdkKey>(
      `SELECT id, kind, environment_id AS "environmentId"
         FROM sdk_keys WHERE key_hash = $1 AND revoked_at IS NULL`,
      [hashToken(secret)],
    );
    if (result.rows[0]) return result.rows[0];
  }
  throw new AppError(401, 'INVALID_SDK_KEY', 'This SDK key is missing, wrong or revoked.');
}
