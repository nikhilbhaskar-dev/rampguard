import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from '@playwright/test';

// Its own database and ports, so this never touches your development data or running servers.
const database = 'postgres://rampguard:local-only-password@localhost:5433/rampguard_e2e_test';
export const dashboardUrl = 'http://localhost:5183';
export const shopUrl = 'http://localhost:5184';

// The public example values. Your real .env is never read.
const example = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));
const env = {
  ...example,
  PORT: '4065',
  DATABASE_URL: database,
  TEST_DATABASE_URL: database,
  DASHBOARD_ORIGIN: dashboardUrl,
  RAMPGUARD_API_URL: 'http://localhost:4065',
  RAMPGUARD_PUBLIC_API_URL: 'http://localhost:4065',
  DEMO_SHOP_PORT: '4165',
} as Record<string, string>;

const server = (name: string, command: string, port: number) => ({
  name,
  command,
  port,
  env,
  cwd: '..',
  reuseExistingServer: false,
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 3000 },
});

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  outputDir: '../node_modules/.cache/playwright',
  // Uses the Chrome you already have instead of downloading another browser.
  use: { channel: 'chrome', trace: 'retain-on-failure' },
  webServer: [
    server('api', 'pnpm --filter @rampguard/api exec tsx test/start-for-e2e.ts', 4065),
    server('shop', 'pnpm --filter @rampguard/demo-shop exec tsx server/index.ts', 4165),
    server('shop page', 'pnpm --filter @rampguard/demo-shop exec vite --port 5184', 5184),
    server('dashboard', 'pnpm --filter @rampguard/dashboard exec vite --port 5183', 5183),
  ],
});
