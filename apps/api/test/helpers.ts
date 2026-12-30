import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config, RateLimits } from '../src/config.js';
import { createPool } from '../src/db.js';
import { RollbackChecker } from '../src/rollback/checker.js';
import { ChangeHub } from '../src/sdk/hub.js';
import { testDatabaseUrl } from './database.js';

export const PASSWORD = 'correct horse battery';
export const DASHBOARD_ORIGIN = 'http://localhost:5173';

export interface Reply {
  status: number;
  body: any;
  headers: Headers;
}

/** Acts like one browser: remembers its login cookie between requests. */
export class Client {
  cookie = '';
  constructor(private readonly baseUrl: string) {}

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    const response = await fetch(this.baseUrl + path, {
      method,
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const setCookie = response.headers.getSetCookie()[0];
    if (setCookie !== undefined) this.cookie = setCookie.split(';')[0] ?? '';
    const text = await response.text();
    return {
      status: response.status,
      body: text ? JSON.parse(text) : undefined,
      headers: response.headers,
    };
  }

  get = (path: string): Promise<Reply> => this.request('GET', path);
  post = (path: string, body: unknown = {}): Promise<Reply> => this.request('POST', path, body);
  patch = (path: string, body: unknown): Promise<Reply> => this.request('PATCH', path, body);
  delete = (path: string): Promise<Reply> => this.request('DELETE', path);
}

export interface Person extends Client {
  id: string;
  email: string;
}

export interface TestApp {
  baseUrl: string;
  checker: RollbackChecker;
  pool: pg.Pool;
  client: () => Client;
  /** Creates an account and signs in. Emails are random, so test files never collide. */
  signUp: (name?: string) => Promise<Person>;
  createProject: (owner: Client) => Promise<string>;
  addMember: (owner: Client, projectId: string, role: string) => Promise<Person>;
}

export const unlimited: RateLimits = {
  loginPerIpAndEmail: 1000,
  loginPerIp: 1000,
  registerPerIp: 1000,
  streamPerIp: 1000,
  evaluatePerIp: 1000,
  eventBatchesPerKey: 1000,
};

export async function startApp(
  overrides: Partial<Config> = {},
  heartbeatMs?: number,
): Promise<TestApp> {
  const config: Config = {
    isProduction: false,
    port: 0,
    databaseUrl: testDatabaseUrl,
    dashboardOrigin: DASHBOARD_ORIGIN,
    allowSignup: true,
    trustProxyHops: 0,
    eventUserSecret: 'test secret used only by automated tests',
    rateLimits: unlimited,
    ...overrides,
  };
  const pool = createPool(config.databaseUrl);
  const hub = new ChangeHub(pool, heartbeatMs);
  // Not started: tests call checkNow() themselves instead of waiting for the timer.
  const checker = new RollbackChecker(pool, hub);
  const server = createApp(pool, config, hub, checker).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  afterAll(async () => {
    hub.closeAll();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });

  const client = (): Client => new Client(baseUrl);

  const signUp = async (name = 'Test Person'): Promise<Person> => {
    const person = client();
    const email = `${randomUUID()}@example.com`;
    const reply = await person.post('/api/auth/register', { email, name, password: PASSWORD });
    if (reply.status !== 201) throw new Error(`Sign up failed: ${JSON.stringify(reply.body)}`);
    return Object.assign(person, { id: reply.body.user.id as string, email });
  };

  const createProject = async (owner: Client): Promise<string> => {
    const reply = await owner.post('/api/projects', { name: 'Shop' });
    return reply.body.project.id as string;
  };

  const addMember = async (owner: Client, projectId: string, role: string): Promise<Person> => {
    const person = await signUp(`The ${role}`);
    const reply = await owner.post(`/api/projects/${projectId}/members`, {
      email: person.email,
      role,
    });
    if (reply.status !== 201) throw new Error(`Adding failed: ${JSON.stringify(reply.body)}`);
    return person;
  };

  return { baseUrl, checker, pool, client, signUp, createProject, addMember };
}
