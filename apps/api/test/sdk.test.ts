import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { RampguardBrowserClient } from '@rampguard/sdk/browser';
import { RampguardClient } from '@rampguard/sdk/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { RollbackChecker } from '../src/rollback/checker.js';
import { ChangeHub } from '../src/sdk/hub.js';
import { testDatabaseUrl } from './database.js';
import { startApp, unlimited, type Person } from './helpers.js';

/** The real SDK against the real API and database. */
const app = await startApp({}, 50);
const timing = { firstRetryMs: 20, maxRetryMs: 50 };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function setUp() {
  const owner = await app.signUp();
  const base = `/api/projects/${await app.createProject(owner)}`;
  await owner.post(`${base}/flags`, { key: 'checkout', name: 'Checkout' });
  const createKey = async (kind: string, env = 'production') => {
    const reply = await owner.post(`${base}/environments/${env}/keys`, { name: kind, kind });
    return { secret: reply.body.secret as string, id: reply.body.key.id as string };
  };
  return { owner, base, createKey };
}

/** Changes a flag's settings, whatever version it is at. */
async function configure(owner: Person, base: string, change: object, env = 'production', key = 'checkout') {
  const { version } = (await owner.get(`${base}/flags/${key}`)).body.flag.environments[env];
  const path = `${base}/flags/${key}/environments/${env}`;
  const reply = await owner.patch(path, { expectedVersion: version, ...change });
  expect(reply.status).toBe(200);
}

function connect(sdkKey: string, apiUrl = app.baseUrl): RampguardClient {
  const client = new RampguardClient({ apiUrl, sdkKey, timing, log: () => undefined });
  cleanups.push(() => {
    client.close();
  });
  return client;
}

/** Reads a raw stream for a moment, to see exactly what travels over the network. */
async function readRaw(sdkKey: string, during: () => Promise<unknown>): Promise<string> {
  const stop = new AbortController();
  const response = await fetch(`${app.baseUrl}/sdk/v1/stream`, {
    headers: { authorization: `Bearer ${sdkKey}` },
    signal: stop.signal,
  });
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  let text = '';
  const reading = (async () => {
    for await (const chunk of response.body ?? []) text += Buffer.from(chunk).toString();
  })().catch(() => undefined);
  await during();
  await new Promise((resolve) => setTimeout(resolve, 150));
  stop.abort();
  await reading;
  return text;
}

const user = { id: 'u1' };

describe('live updates to servers', () => {
  it('pushes switch, percentage, rule and archive changes', async () => {
    const { owner, base, createKey } = await setUp();
    const client = connect((await createKey('server')).secret);
    expect(await client.ready()).toBe(true);
    expect(client.evaluate('checkout', user)).toMatchObject({ enabled: false, reason: 'FLAG_OFF' });

    const expectSoon = (reason: string, enabled: boolean) =>
      vi.waitFor(() => {
        expect(client.evaluate('checkout', user)).toMatchObject({ enabled, reason });
      });

    await configure(owner, base, { enabled: true, rolloutBps: 10_000 });
    await expectSoon('ROLLOUT', true);
    const conditions = [{ attribute: 'id', operator: 'in', values: ['u1'] }];
    await configure(owner, base, { rules: [{ conditions, enabled: false }] });
    await expectSoon('RULE_MATCH', false);
    await owner.post(`${base}/flags/checkout/archive`);
    await expectSoon('FLAG_NOT_FOUND', false);
  });

  it('keeps environments and projects apart', async () => {
    const { owner, base, createKey } = await setUp();
    const other = await setUp();
    const production = connect((await createKey('server')).secret);
    const development = connect((await createKey('server', 'development')).secret);
    const stranger = connect((await other.createKey('server')).secret);
    await Promise.all([production.ready(), development.ready(), stranger.ready()]);

    await configure(owner, base, { enabled: true, rolloutBps: 10_000 });
    await vi.waitFor(() => {
      expect(production.isEnabled('checkout', user)).toBe(true);
    });
    expect(development.isEnabled('checkout', user)).toBe(false);
    expect(stranger.isEnabled('checkout', user)).toBe(false);
  });

  it('ends on the latest of many quick changes', async () => {
    const { owner, base, createKey } = await setUp();
    const client = connect((await createKey('server')).secret);
    await client.ready();
    for (let i = 0; i < 9; i++) await configure(owner, base, { enabled: i % 2 === 0, rolloutBps: 10_000 });
    await vi.waitFor(() => {
      expect(client.isEnabled('checkout', user)).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.isEnabled('checkout', user)).toBe(true);
  });

  it('sends heartbeats, and nothing for a refused change', async () => {
    const { owner, base, createKey } = await setUp();
    const text = await readRaw((await createKey('server')).secret, () =>
      owner.patch(`${base}/flags/checkout/environments/production`, {
        expectedVersion: 99,
        enabled: true,
      }),
    );
    expect(text).toContain(': ping');
    expect(text.match(/event: snapshot/g)).toHaveLength(1);
  });

  it('recovers when the API restarts, including changes made meanwhile', async () => {
    const { owner, base, createKey } = await setUp();
    const { secret } = await createKey('server');
    const config = loadConfig({
      DATABASE_URL: testDatabaseUrl,
      DASHBOARD_ORIGIN: 'http://localhost:5173',
      ALLOW_SIGNUP: 'true',
      EVENT_USER_SECRET: 'x'.repeat(32),
    });
    const startSecondApi = async (port: number) => {
      const pool = createPool(testDatabaseUrl);
      const hub = new ChangeHub(pool);
      const server = createApp(pool, config, hub, new RollbackChecker(pool, hub)).listen(port);
      await new Promise((resolve) => server.once('listening', resolve));
      return {
        port: (server.address() as AddressInfo).port,
        // The same steps as shutDown() in server.ts. It would hang here if streams stayed open.
        stop: async () => {
          hub.closeAll();
          await new Promise((resolve) => {
            server.close(resolve);
            server.closeIdleConnections();
          });
          await pool.end();
        },
      };
    };

    const first = await startSecondApi(0);
    const client = connect(secret, `http://127.0.0.1:${String(first.port)}`);
    await client.ready();
    await first.stop();
    await vi.waitFor(() => {
      expect(client.status).toBe('reconnecting');
    });
    await configure(owner, base, { enabled: true, rolloutBps: 10_000 });
    expect(client.isEnabled('checkout', user)).toBe(false); // last known value

    const second = await startSecondApi(first.port);
    await vi.waitFor(() => {
      expect(client.isEnabled('checkout', user)).toBe(true);
    });
    await second.stop();
  });
});

describe('SDK keys', () => {
  it('disconnect at once when revoked', async () => {
    const { owner, base, createKey } = await setUp();
    const [revoked, kept] = [await createKey('server'), await createKey('server')];
    const [client, other] = [connect(revoked.secret), connect(kept.secret)];
    await Promise.all([client.ready(), other.ready()]);
    await owner.delete(`${base}/environments/production/keys/${revoked.id}`);
    await vi.waitFor(() => {
      expect(client.status).toBe('unauthorized');
    });
    expect(other.status).toBe('live');
  });

  it.each([undefined, 'Bearer', 'Bearer rg_srv_wrong', 'Basic abc'])(
    'refuses the header %j',
    async (authorization) => {
      const headers = authorization ? { authorization } : {};
      for (const [method, path] of [['GET', 'stream'], ['POST', 'evaluate']] as const) {
        const reply = await app.client().request(method, `/sdk/v1/${path}`, undefined, headers);
        expect([reply.status, reply.body.error.code]).toEqual([401, 'INVALID_SDK_KEY']);
      }
    },
  );

  it('are not accepted by the management API', async () => {
    const { base, createKey } = await setUp();
    const { secret } = await createKey('server');
    const reply = await app.client().request('GET', base, undefined, { authorization: `Bearer ${secret}` });
    expect(reply.status).toBe(401);
  });
});

describe('browser keys', () => {
  async function setUpSecrets() {
    const project = await setUp();
    const { owner, base } = project;
    await owner.post(`${base}/flags`, { key: 'banner', name: 'Banner', browserVisible: true });
    const conditions = [{ attribute: 'email', operator: 'ends_with', value: 'SECRET-RULE' }];
    for (const key of ['banner', 'checkout']) {
      const change = { enabled: true, rolloutBps: 5000, rules: [{ conditions, enabled: true }] };
      await configure(owner, base, change, 'production', key);
    }
    const { secret } = await project.createKey('browser');
    const evaluateAs = (id: string, attributes?: object) =>
      app.client().request('POST', '/sdk/v1/evaluate', { user: { id, attributes } }, {
        authorization: `Bearer ${secret}`,
      });
    return { ...project, secret, evaluateAs };
  }

  it('never expose rules, percentages, salts or flags that are not browser visible', async () => {
    const { owner, base, secret, evaluateAs } = await setUpSecrets();
    const streamed = await readRaw(secret, () =>
      configure(owner, base, { rolloutBps: 6000 }, 'production', 'banner'),
    );
    expect(streamed.replaceAll(': ping\n\n', '')).toBe('event: changed\ndata: {}\n\n'.repeat(2));

    const reply = await evaluateAs('u1', { email: 'a@SECRET-RULE' });
    expect(reply.body).toEqual({
      revision: expect.any(Number),
      flags: { banner: { enabled: true, version: 3 } },
    });
  });

  it('give the same answers as the server SDK', async () => {
    const { createKey, evaluateAs } = await setUpSecrets();
    const server = connect((await createKey('server')).secret);
    await server.ready();
    const ids = Array.from({ length: 40 }, (_, n) => `user-${String(n)}`);
    const browser = await Promise.all(
      ids.map(async (id) => (await evaluateAs(id)).body.flags.banner.enabled),
    );
    expect(browser).toEqual(ids.map((id) => server.isEnabled('banner', { id })));
    expect(new Set(browser).size).toBe(2); // at 50%, both answers should appear
  });

  it('update live through the browser SDK', async () => {
    const { owner, base, secret } = await setUpSecrets();
    const client = new RampguardBrowserClient({ apiUrl: app.baseUrl, sdkKey: secret, user, timing });
    cleanups.push(() => {
      client.close();
    });
    await configure(owner, base, { rolloutBps: 10_000 }, 'production', 'banner');
    await vi.waitFor(() => {
      expect(client.isEnabled('banner')).toBe(true);
    });
    await configure(owner, base, { enabled: false }, 'production', 'banner');
    await vi.waitFor(() => {
      expect(client.isEnabled('banner', true)).toBe(false);
    });
  });

  it('are the only keys allowed to ask the API to decide', async () => {
    const { createKey } = await setUp();
    const headers = { authorization: `Bearer ${(await createKey('server')).secret}` };
    const reply = await app.client().request('POST', '/sdk/v1/evaluate', { user }, headers);
    expect([reply.status, reply.body.error.code]).toEqual([403, 'WRONG_KEY_KIND']);
  });

  it('work from any website, without cookies', async () => {
    const { secret } = await setUpSecrets();
    const headers = { origin: 'https://customer.example', authorization: `Bearer ${secret}` };
    const preflight = await app.client().request('OPTIONS', '/sdk/v1/evaluate', undefined, headers);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization');
    const reply = await app.client().request('POST', '/sdk/v1/evaluate', { user }, headers);
    expect(reply.status).toBe(200);
    expect(reply.headers.get('access-control-allow-origin')).toBe('*');
    expect(reply.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('are rate limited', async () => {
    const limited = await startApp({ rateLimits: { ...unlimited, evaluatePerIp: 2 } });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await limited.client().post('/sdk/v1/evaluate', { user })).status);
    }
    expect(statuses).toEqual([401, 401, 429]);
  });
});

describe('demo seed', () => {
  const run = (env: Record<string, string> = {}) =>
    promisify(execFile)('npx', ['tsx', 'src/seed-demo-cli.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...process.env,
        DATABASE_URL: testDatabaseUrl,
        DEMO_PASSWORD: 'demo password',
        DEMO_SERVER_KEY: `rg_srv_${'local-only'.repeat(4)}`,
        DEMO_BROWSER_KEY: `rg_web_${'local-only'.repeat(4)}`,
        ...env,
      },
    });

  it('can run twice, and creates a demo that works end to end', async () => {
    await run();
    await run();
    const demo = app.client() as Person;
    const login = { email: 'demo@rampguard.example', password: 'demo password' };
    expect((await demo.post('/api/auth/login', login)).status).toBe(200);
    const { projects } = (await demo.get('/api/projects')).body;
    expect(projects).toHaveLength(1);

    const client = connect(`rg_srv_${'local-only'.repeat(4)}`);
    await client.ready();
    const base = `/api/projects/${String(projects[0].id)}`;
    const release = { enabled: true, rolloutBps: 10_000 };
    await configure(demo, base, release, 'production', 'new-checkout');
    await vi.waitFor(() => {
      expect(client.isEnabled('new-checkout', user)).toBe(true);
    });
  });

  it('refuses the public example keys in production', async () => {
    await expect(run({ NODE_ENV: 'production' })).rejects.toThrow('example SDK keys are public');
  });
});
