import { Router, type Request } from 'express';
import type pg from 'pg';
import type { Config } from '../config.js';
import { loginSchema, registerSchema } from '../contracts.js';
import { inTransaction } from '../db.js';
import { AppError } from '../http/errors.js';
import { ipKey, limiter, MINUTE } from '../http/rate-limit.js';
import { hashPassword, verifyPassword } from './password.js';
import { endSession, requireUser, startSession, type SignedInUser } from './sessions.js';

function ipAndEmailKey(req: Request): string {
  const body = req.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  return `${ipKey(req)}|${email.slice(0, 254)}`;
}

export function authRoutes(pool: pg.Pool, config: Config): Router {
  const router = Router();
  const { rateLimits, isProduction } = config;
  const window = 15 * MINUTE;

  const limitRegister = limiter({
    windowMs: 60 * MINUTE,
    limit: rateLimits.registerPerIp,
    key: ipKey,
  });
  const limitLoginByIp = limiter({
    windowMs: window,
    limit: rateLimits.loginPerIp,
    onlyFailures: true,
    key: ipKey,
  });
  // Never limit by email alone: anyone could then lock another person out of their account.
  const limitLoginByEmail = limiter({
    windowMs: window,
    limit: rateLimits.loginPerIpAndEmail,
    onlyFailures: true,
    key: ipAndEmailKey,
  });

  // Checked when the email is unknown, so both cases take equally long.
  const decoyHash = hashPassword('nobody has this password');

  router.post('/register', limitRegister, async (req, res) => {
    if (!config.allowSignup) {
      throw new AppError(403, 'SIGNUP_CLOSED', 'New accounts are closed.');
    }
    const body = registerSchema.parse(req.body);
    const passwordHash = await hashPassword(body.password);
    const user = await inTransaction(pool, async (tx) => {
      const result = await tx.query<SignedInUser>(
        `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING id, email, name, is_demo AS "isDemo"`,
        [body.email, body.name, passwordHash],
      );
      const created = result.rows[0];
      if (!created) throw new AppError(409, 'EMAIL_TAKEN', 'This email already has an account.');
      await startSession(tx, res, created.id, isProduction);
      return created;
    });
    res.status(201).json({ user });
  });

  router.post('/login', limitLoginByIp, limitLoginByEmail, async (req, res) => {
    const body = loginSchema.parse(req.body);
    const result = await pool.query<SignedInUser & { passwordHash: string }>(
      `SELECT id, email, name, is_demo AS "isDemo", password_hash AS "passwordHash"
         FROM users WHERE lower(email) = $1`,
      [body.email],
    );
    const found = result.rows[0];
    const passwordIsRight = await verifyPassword(
      body.password,
      found?.passwordHash ?? (await decoyHash),
    );
    if (!found || !passwordIsRight) {
      throw new AppError(401, 'WRONG_LOGIN', 'Wrong email or password.');
    }
    await startSession(pool, res, found.id, isProduction);
    // Listed one by one, so the password hash can never slip into the response.
    const { id, email, name, isDemo } = found;
    res.json({ user: { id, email, name, isDemo } });
  });

  router.post('/logout', async (req, res) => {
    await endSession(pool, req, res, isProduction);
    res.status(204).end();
  });

  router.get('/me', async (req, res) => {
    res.json({ user: await requireUser(pool, req) });
  });

  return router;
}
