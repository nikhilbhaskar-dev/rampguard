import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { DASHBOARD_ORIGIN, PASSWORD, startApp, unlimited } from './helpers.js';

const app = await startApp();

describe('accounts', () => {
  it('signs up, signs out and signs in again', async () => {
    const person = await app.signUp('Asha');
    expect((await person.get('/api/auth/me')).body.user).toEqual({
      id: person.id,
      email: person.email,
      name: 'Asha',
      isDemo: false,
    });

    expect((await person.post('/api/auth/logout')).status).toBe(204);
    expect((await person.get('/api/auth/me')).status).toBe(401);

    const login = await person.post('/api/auth/login', {
      email: `  ${person.email.toUpperCase()} `,
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(Object.keys(login.body.user as object).sort()).toEqual(['email', 'id', 'isDemo', 'name']);
    expect((await person.get('/api/auth/me')).status).toBe(200);
  });

  it('really ends the session on logout, even for a copied cookie', async () => {
    const person = await app.signUp();
    const thief = app.client();
    thief.cookie = person.cookie;
    expect((await thief.get('/api/auth/me')).status).toBe(200);
    await person.post('/api/auth/logout');
    expect((await thief.get('/api/auth/me')).status).toBe(401);
  });

  it('rejects an expired session', async () => {
    const person = await app.signUp();
    await app.pool.query(`UPDATE sessions SET expires_at = now() WHERE user_id = $1`, [person.id]);
    expect((await person.get('/api/auth/me')).status).toBe(401);
  });

  it('refuses a second account with the same email, ignoring case', async () => {
    const { email } = await app.signUp();
    const reply = await app.client().post('/api/auth/register', {
      email: email.toUpperCase(),
      name: 'Copy',
      password: PASSWORD,
    });
    expect([reply.status, reply.body.error.code]).toEqual([409, 'EMAIL_TAKEN']);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { email } = await app.signUp();
    const attempts = [
      { email, password: 'wrong password' },
      { email: 'nobody@example.com', password: PASSWORD },
    ];
    for (const attempt of attempts) {
      const reply = await app.client().post('/api/auth/login', attempt);
      expect([reply.status, reply.body.error.code]).toEqual([401, 'WRONG_LOGIN']);
    }
  });

  it('can close sign-ups', async () => {
    const closed = await startApp({ allowSignup: false });
    await expect(closed.signUp()).rejects.toThrow('SIGNUP_CLOSED');
  });
});

describe('stored secrets', () => {
  it('stores neither the password nor the session token', async () => {
    const person = await app.signUp();
    const token = person.cookie.split('=')[1] ?? '';
    const stored = await app.pool.query(
      `SELECT u.password_hash, s.token_hash FROM users u JOIN sessions s ON s.user_id = u.id
        WHERE u.id = $1`,
      [person.id],
    );
    expect(stored.rows[0].password_hash).toMatch(/^scrypt\$/);
    expect(stored.rows[0].password_hash).not.toContain(PASSWORD);
    expect((stored.rows[0].token_hash as Buffer).toString()).not.toContain(token);
  });

  it('salts passwords, so equal passwords have different hashes', async () => {
    const [first, second] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    expect(first).not.toBe(second);
    expect(await verifyPassword(PASSWORD, first)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, first)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'not a hash')).toBe(false);
  });
});

describe('cookie and cross-site protection', () => {
  it.each([
    [false, false],
    [true, true],
  ])('sets a safe cookie (production: %s)', async (isProduction, secure) => {
    const target = await startApp({ isProduction });
    const reply = await target.client().post('/api/auth/register', {
      email: `cookie-${String(isProduction)}@example.com`,
      name: 'Cookie',
      password: PASSWORD,
    });
    const cookie = reply.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie.includes('Secure')).toBe(secure);
  });

  it('refuses writes from another website but allows the dashboard', async () => {
    const person = await app.signUp();
    const createFrom = (origin: string) =>
      person.request('POST', '/api/projects', { name: 'P' }, { origin });
    const evil = await createFrom('https://evil.example');
    expect([evil.status, evil.body.error.code]).toEqual([403, 'WRONG_ORIGIN']);
    expect((await createFrom('null')).status).toBe(403);
    expect((await createFrom(DASHBOARD_ORIGIN)).status).toBe(201);
  });
});

describe('rate limits', () => {
  it('blocks repeated failures for one email without locking out other people', async () => {
    const limited = await startApp({
      rateLimits: { ...unlimited, loginPerIpAndEmail: 3 },
    });
    const [target, other] = [await limited.signUp(), await limited.signUp()];
    const login = (email: string, password: string) =>
      limited.client().post('/api/auth/login', { email, password });

    // Successful logins never count.
    for (let i = 0; i < 5; i++) expect((await login(target.email, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await login(target.email, 'wrong')).status).toBe(401);

    const blocked = await login(target.email.toUpperCase(), PASSWORD);
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'TOO_MANY_REQUESTS']);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await login(other.email, PASSWORD)).status).toBe(200);
  });

  it('blocks one address that tries many emails', async () => {
    const limited = await startApp({
      rateLimits: { ...unlimited, loginPerIp: 3 },
    });
    const attempt = (n: number) =>
      limited.client().post('/api/auth/login', { email: `x${String(n)}@example.com`, password: 'x' });
    for (let i = 0; i < 3; i++) expect((await attempt(i)).status).toBe(401);
    expect((await attempt(4)).status).toBe(429);
  });

  it('limits sign-ups', async () => {
    const limited = await startApp({
      rateLimits: { ...unlimited, registerPerIp: 1 },
    });
    await limited.signUp();
    await expect(limited.signUp()).rejects.toThrow('TOO_MANY_REQUESTS');
  });
});

describe('bad requests', () => {
  const register = (body: unknown) => app.client().post('/api/auth/register', body);

  it('names the invalid fields', async () => {
    const reply = await register({ email: 'nope', name: '', password: 'short' });
    expect(reply.status).toBe(400);
    const paths = reply.body.error.fields.map((field: { path: string }) => field.path);
    expect(paths).toEqual(['email', 'name', 'password']);
  });

  it.each([
    ['broken JSON', '{"email":'],
    ['a missing body', undefined],
    ['an unknown field', { email: 'a@b.co', name: 'A', password: PASSWORD, isDemo: true }],
    ['text Postgres cannot store', { email: 'z@b.co', name: 'a\u0000b', password: PASSWORD }],
  ])('answers 400 for %s', async (_name, body) => {
    expect((await app.client().request('POST', '/api/auth/register', body)).status).toBe(400);
  });

  it('answers 413 for a huge body and 404 for an unknown path', async () => {
    expect((await register({ name: 'x'.repeat(200_000) })).status).toBe(413);
    const missing = await app.client().get('/api/nothing-here');
    expect([missing.status, missing.body.error.code]).toEqual([404, 'NOT_FOUND']);
    expect(missing.body.error.requestId).toBe(missing.headers.get('x-request-id'));
  });

  it('reports health', async () => {
    expect((await app.client().get('/health/live')).status).toBe(200);
    expect((await app.client().get('/health/ready')).status).toBe(200);
  });
});
