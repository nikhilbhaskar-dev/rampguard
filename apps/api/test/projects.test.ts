import { describe, expect, it } from 'vitest';
import { hashToken } from '../src/tokens.js';
import { startApp } from './helpers.js';

const app = await startApp();

async function setUp() {
  const owner = await app.signUp('Owner');
  const projectId = await app.createProject(owner);
  return { owner, projectId, base: `/api/projects/${projectId}` };
}

describe('projects', () => {
  it('come with two environments and are listed only for members', async () => {
    const { owner, projectId, base } = await setUp();
    const project = { id: projectId, name: 'Shop', isDemo: false, role: 'owner' };
    const reply = await owner.get(base);
    expect(reply.body.project).toEqual(project);
    expect(reply.body.environments.map((e: { key: string }) => e.key)).toEqual([
      'development',
      'production',
    ]);
    expect((await owner.get('/api/projects')).body.projects).toEqual([project]);
    const stranger = await app.signUp();
    expect((await stranger.get('/api/projects')).body.projects).toEqual([]);
  });
});

describe('members', () => {
  it('can be added, changed and removed, which takes effect immediately', async () => {
    const { owner, projectId, base } = await setUp();
    const member = await app.addMember(owner, projectId, 'viewer');
    const newFlag = { key: 'a', name: 'A' };
    expect((await member.post(`${base}/flags`, newFlag)).status).toBe(403);

    await owner.patch(`${base}/members/${member.id}`, { role: 'editor' });
    expect((await member.post(`${base}/flags`, newFlag)).status).toBe(201);

    expect((await owner.delete(`${base}/members/${member.id}`)).status).toBe(204);
    expect((await member.get(base)).status).toBe(404);
  });

  it('must already have an account and can join only once', async () => {
    const { owner, base } = await setUp();
    const add = (email: string) => owner.post(`${base}/members`, { email, role: 'viewer' });
    expect((await add('nobody@example.com')).body.error.code).toBe('USER_NOT_FOUND');
    expect((await add(owner.email)).body.error.code).toBe('ALREADY_MEMBER');
  });

  it('always include one owner', async () => {
    const { owner, base } = await setUp();
    const self = `${base}/members/${owner.id}`;
    expect((await owner.patch(self, { role: 'viewer' })).body.error.code).toBe('LAST_OWNER');
    expect((await owner.delete(self)).body.error.code).toBe('LAST_OWNER');
  });

  it('keep one owner even when two owners leave at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const { owner, projectId, base } = await setUp();
      const second = await app.addMember(owner, projectId, 'owner');
      const replies = await Promise.all([
        owner.delete(`${base}/members/${owner.id}`),
        second.delete(`${base}/members/${second.id}`),
      ]);
      expect(replies.map((reply) => reply.status).sort()).toEqual([204, 409]);
    }
  });
});

describe('SDK keys', () => {
  it.each([
    ['server', /^rg_srv_[\w-]{43}$/],
    ['browser', /^rg_web_[\w-]{43}$/],
  ])('shows a %s key once and stores only its hash', async (kind, format) => {
    const { owner, projectId, base } = await setUp();
    const path = `${base}/environments/production/keys`;
    const created = await owner.post(path, { name: 'Shop', kind });
    const secret = created.body.secret as string;
    expect(created.status).toBe(201);
    expect(secret).toMatch(format);

    const list = await owner.get(path);
    expect(list.body.keys).toMatchObject([{ name: 'Shop', kind, keyHint: secret.slice(-4) }]);
    const audit = await owner.get(`${base}/audit-log`);
    expect(JSON.stringify([list.body, audit.body])).not.toContain(secret);

    const stored = await app.pool.query(
      `SELECT k.* FROM sdk_keys k JOIN environments e ON e.id = k.environment_id
        WHERE e.project_id = $1`,
      [projectId],
    );
    expect(stored.rows[0].key_hash).toEqual(hashToken(secret));
    expect(JSON.stringify(stored.rows)).not.toContain(secret);
    expect((await owner.get(`${base}/environments/development/keys`)).body.keys).toEqual([]);
  });

  it('can be revoked once, and only through their own project', async () => {
    const { owner, base } = await setUp();
    const path = `${base}/environments/production/keys`;
    const created = await owner.post(path, { name: 'Shop', kind: 'server' });
    const id = created.body.key.id as string;

    const other = await setUp();
    const wrongProject = `${other.base}/environments/production/keys/${id}`;
    expect((await other.owner.delete(wrongProject)).status).toBe(404);
    expect((await owner.delete(`${base}/environments/development/keys/${id}`)).status).toBe(404);

    expect((await owner.delete(`${path}/${id}`)).status).toBe(204);
    expect((await owner.delete(`${path}/${id}`)).status).toBe(404);
    expect((await owner.get(path)).body.keys[0].revokedAt).toEqual(expect.any(String));
  });
});
