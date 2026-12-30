import type { CookieOptions, Request, Response } from 'express';
import type { Queryable } from '../db.js';
import { AppError } from '../http/errors.js';
import { createToken, hashToken } from '../tokens.js';

const COOKIE_NAME = 'rampguard_session';
const SESSION_DAYS = 7;

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
  isDemo: boolean;
}

const cookieOptions = (isProduction: boolean): CookieOptions => ({
  httpOnly: true, // page scripts cannot read it
  secure: isProduction, // HTTPS only
  sameSite: 'lax', // not sent with writes from other websites
  path: '/',
});

function readSessionToken(req: Request): string | undefined {
  const prefix = `${COOKIE_NAME}=`;
  const cookies = req.headers.cookie?.split(';').map((part) => part.trim()) ?? [];
  return cookies.find((cookie) => cookie.startsWith(prefix))?.slice(prefix.length);
}

export async function startSession(
  db: Queryable,
  res: Response,
  userId: string,
  isProduction: boolean,
): Promise<void> {
  const token = createToken();
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()', [userId]);
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [userId, hashToken(token), SESSION_DAYS],
  );
  res.cookie(COOKIE_NAME, token, {
    ...cookieOptions(isProduction),
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

export async function endSession(
  db: Queryable,
  req: Request,
  res: Response,
  isProduction: boolean,
): Promise<void> {
  const token = readSessionToken(req);
  if (token !== undefined) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  }
  res.clearCookie(COOKIE_NAME, cookieOptions(isProduction));
}

export async function requireUser(db: Queryable, req: Request): Promise<SignedInUser> {
  const token = readSessionToken(req);
  if (token !== undefined) {
    const result = await db.query<SignedInUser>(
      `SELECT u.id, u.email, u.name, u.is_demo AS "isDemo"
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    if (result.rows[0]) return result.rows[0];
  }
  throw new AppError(401, 'NOT_SIGNED_IN', 'Please sign in.');
}
