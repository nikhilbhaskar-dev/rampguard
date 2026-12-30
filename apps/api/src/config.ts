import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.string().min(1),
  DASHBOARD_ORIGIN: z.url().refine((url) => new URL(url).origin === url, {
    error: 'Use only the origin, such as https://example.com, without a path or final slash',
  }),
  // Not z.coerce.boolean(), which turns the text "false" into true.
  ALLOW_SIGNUP: z.enum(['true', 'false']),
  EVENT_USER_SECRET: z.string().min(32),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export interface RateLimits {
  /** Failed logins per 15 minutes. */
  loginPerIpAndEmail: number;
  loginPerIp: number;
  /** Attempts per hour. */
  registerPerIp: number;
  /** SDK requests per minute. */
  streamPerIp: number;
  evaluatePerIp: number;
  eventBatchesPerKey: number;
}

export interface Config {
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  dashboardOrigin: string;
  allowSignup: boolean;
  trustProxyHops: number;
  /** Mixed into user IDs before storing them, so they cannot be read back from the database. */
  eventUserSecret: string;
  rateLimits: RateLimits;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    // Name the variable and the problem, never its value: it could be a secret.
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment settings:\n${problems.join('\n')}`);
  }
  const values = result.data;
  if (values.NODE_ENV === 'production' && values.EVENT_USER_SECRET.includes('local-only')) {
    throw new Error('EVENT_USER_SECRET still has its public example value. Generate your own.');
  }
  return {
    isProduction: values.NODE_ENV === 'production',
    port: values.PORT,
    databaseUrl: values.DATABASE_URL,
    dashboardOrigin: values.DASHBOARD_ORIGIN,
    allowSignup: values.ALLOW_SIGNUP === 'true',
    eventUserSecret: values.EVENT_USER_SECRET,
    trustProxyHops: values.TRUST_PROXY_HOPS,
    rateLimits: {
      loginPerIpAndEmail: 5,
      loginPerIp: 30,
      registerPerIp: 5,
      streamPerIp: 60,
      evaluatePerIp: 120,
      eventBatchesPerKey: 600,
    },
  };
}
