import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { startApp, type Client } from './helpers.js';

const app = await startApp();

const roles = ['viewer', 'editor', 'owner'] as const;
type Role = (typeof roles)[number];

const config = '/flags/checkout/environments/production';
const nobody = randomUUID();

/** Every project route, with the lowest role allowed to use it. */
const routes: [method: string, path: string, lowestRole: Role, body?: object][] = [
  ['GET', '', 'viewer'],
  ['GET', '/members', 'viewer'],
  ['GET', '/flags', 'viewer'],
  ['GET', '/flags/checkout', 'viewer'],
  ['GET', '/audit-log', 'viewer'],
  ['POST', '/flags', 'editor', {}],
  ['PATCH', '/flags/checkout', 'editor', {}],
  ['PATCH', config, 'editor', {}],
  ['POST', '/flags/missing/archive', 'editor', {}],
  ['GET', '/flags/checkout/environments/production/metrics', 'viewer'],
  ['GET', '/flags/checkout/environments/production/rollbacks', 'viewer'],
  ['PUT', '/flags/checkout/environments/production/rollback-policy', 'editor', {}],
  ['POST', '/demo-reset', 'editor', {}],
  ['POST', '/members', 'owner', {}],
  ['PATCH', `/members/${nobody}`, 'owner', {}],
  ['DELETE', `/members/${nobody}`, 'owner'],
  ['GET', '/environments/production/keys', 'owner'],
  ['POST', '/environments/production/keys', 'owner', {}],
  ['DELETE', `/environments/production/keys/${nobody}`, 'owner'],
];

let projectId: string;
let outsider: Client;
let members: Record<Role, Client>;

beforeAll(async () => {
  const owner = await app.signUp();
  projectId = await app.createProject(owner);
  await owner.post(`/api/projects/${projectId}/flags`, { key: 'checkout', name: 'Checkout' });
  const [viewer, editor, stranger] = await Promise.all([
    app.addMember(owner, projectId, 'viewer'),
    app.addMember(owner, projectId, 'editor'),
    app.signUp(),
  ]);
  members = { viewer, editor, owner };
  outsider = stranger;
  await app.createProject(outsider); // owning another project must not help
});

describe.each(routes)('%s /projects/:id%s', (method, path, lowestRole, body) => {
  const callAs = async (client: Client, id = projectId) =>
    (await client.request(method, `/api/projects/${id}${path}`, body)).status;

  it('is 401 when signed out', async () => {
    expect(await callAs(app.client())).toBe(401);
  });

  it('looks like a missing project to outsiders', async () => {
    const real = await outsider.request(method, `/api/projects/${projectId}${path}`, body);
    const fake = await outsider.request(method, `/api/projects/${randomUUID()}${path}`, body);
    expect([real.status, real.body.error.message]).toEqual([404, fake.body.error.message]);
    expect(fake.status).toBe(404);
    expect(await callAs(outsider, 'not-an-id')).toBe(404);
  });

  it(`needs at least ${lowestRole}`, async () => {
    for (const role of roles) {
      const allowed = roles.indexOf(role) >= roles.indexOf(lowestRole);
      const status = await callAs(members[role]);
      // Allowed calls send empty data, so they may answer 400 or 404, but never 403.
      if (allowed) expect(status, role).not.toBe(403);
      else expect(status, role).toBe(403);
    }
  });
});

describe('the public demo login', () => {
  it('can release in the demo project but do nothing else', async () => {
    const owner = await app.signUp();
    const demoProject = await app.createProject(owner);
    const demo = await app.addMember(owner, demoProject, 'viewer');
    const base = `/api/projects/${demoProject}`;
    await owner.post(`${base}/flags`, { key: 'checkout', name: 'Checkout' });
    await app.pool.query('UPDATE users SET is_demo = true WHERE id = $1', [demo.id]);

    const release = { expectedVersion: 1, enabled: true, rolloutBps: 1000 };
    expect((await demo.patch(base + config, release)).status).toBe(403); // not a demo project yet

    await app.pool.query('UPDATE projects SET is_demo = true WHERE id = $1', [demoProject]);
    expect((await demo.patch(base + config, release)).status).toBe(200);

    const refused = await Promise.all([
      demo.patch(base + config, { expectedVersion: 2, rules: [] }),
      demo.post(`${base}/flags`, { key: 'rude-words', name: 'Rude' }),
      demo.patch(`${base}/flags/checkout`, { name: 'Rude' }),
      demo.post(`${base}/environments/production/keys`, { name: 'k', kind: 'server' }),
      demo.post('/api/projects', { name: 'Mine' }),
    ]);
    expect(refused.map((reply) => reply.status)).toEqual([403, 403, 403, 403, 403]);

    const other = await app.createProject(owner);
    const invite = await owner.post(`/api/projects/${other}/members`, {
      email: demo.email,
      role: 'viewer',
    });
    expect(invite.body.error.code).toBe('DEMO_USER');
  });
});
