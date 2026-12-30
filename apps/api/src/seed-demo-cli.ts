import { z } from 'zod';
import { hashPassword } from './auth/password.js';
import { createPool, inTransaction } from './db.js';
import { createFlag } from './flags/create.js';
import { createProject } from './projects/create.js';
import { useDemoPolicies } from './projects/demo.js';
import { hashToken } from './tokens.js';

/**
 * Creates the demo login, project, flags and SDK keys used by apps/demo-shop.
 * Safe to run again: it adds what is missing and leaves existing flags alone.
 */
const DEMO_EMAIL = 'demo@rampguard.example';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  DEMO_PASSWORD: z.string().min(10),
  DEMO_SERVER_KEY: z.string().regex(/^rg_srv_[\w-]{32,}$/, 'Must be rg_srv_ and 32+ characters'),
  DEMO_BROWSER_KEY: z.string().regex(/^rg_web_[\w-]{32,}$/, 'Must be rg_web_ and 32+ characters'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  console.error(`Fix these settings in .env (see .env.example):\n${problems.join('\n')}`);
  process.exit(1);
}
const env = parsed.data;

const keys = [
  { kind: 'server', name: 'Demo shop server', secret: env.DEMO_SERVER_KEY },
  { kind: 'browser', name: 'Demo shop browser', secret: env.DEMO_BROWSER_KEY },
];
if (env.NODE_ENV === 'production' && keys.some((key) => key.secret.includes('local-only'))) {
  console.error('The example SDK keys are public. Generate your own before using production.');
  process.exit(1);
}

const pool = createPool(env.DATABASE_URL);
const passwordHash = await hashPassword(env.DEMO_PASSWORD);

await inTransaction(pool, async (tx) => {
  const user = await tx.query<{ id: string }>(
    `INSERT INTO users (email, name, password_hash, is_demo) VALUES ($1, 'Demo visitor', $2, true)
     ON CONFLICT ((lower(email))) DO UPDATE SET password_hash = excluded.password_hash
     RETURNING id`,
    [DEMO_EMAIL, passwordHash],
  );
  const userId = user.rows[0]?.id;
  if (userId === undefined) throw new Error('Could not create the demo user');

  const existing = await tx.query<{ id: string }>(
    'SELECT id FROM projects WHERE is_demo AND created_by = $1',
    [userId],
  );
  const projectId =
    existing.rows[0]?.id ??
    (await createProject(tx, { name: 'Dabba shop', userId, role: 'viewer', isDemo: true }));

  await createFlag(tx, projectId, userId, {
    key: 'new-checkout',
    name: 'New checkout',
    description: 'One-step checkout for returning shoppers',
    browserVisible: false,
  });
  await createFlag(tx, projectId, userId, {
    key: 'free-delivery',
    name: 'Free delivery',
    description: 'Removes the delivery fee and shows a banner',
    browserVisible: true,
  });

  await useDemoPolicies(tx, projectId);

  for (const key of keys) {
    await tx.query(
      `INSERT INTO sdk_keys (environment_id, kind, name, key_hash, key_hint, created_by)
       SELECT id, $2, $3, $4, $5, $6 FROM environments WHERE project_id = $1 AND key = 'production'
       ON CONFLICT DO NOTHING`,
      [projectId, key.kind, key.name, hashToken(key.secret), key.secret.slice(-4), userId],
    );
  }
});
await pool.end();
console.log(`Demo project ready. Sign in as ${DEMO_EMAIL} with your DEMO_PASSWORD.`);
