import { describe, expect, it } from 'vitest';
import { startApp } from './helpers.js';

const app = await startApp();

const rule = {
  conditions: [{ attribute: 'country', operator: 'in', values: ['IN'] }],
  enabled: true,
};

async function setUp() {
  const owner = await app.signUp('Owner');
  const projectId = await app.createProject(owner);
  const base = `/api/projects/${projectId}`;
  const created = await owner.post(`${base}/flags`, { key: 'checkout', name: 'Checkout' });
  const revisions = async (): Promise<Record<string, number>> => {
    const { environments } = (await owner.get(base)).body;
    return Object.fromEntries(
      environments.map((e: { key: string; revision: number }) => [e.key, e.revision]),
    );
  };
  return {
    owner,
    projectId,
    base,
    created,
    flag: `${base}/flags/checkout`,
    production: `${base}/flags/checkout/environments/production`,
    revisions,
    audit: async () => (await owner.get(`${base}/audit-log`)).body.entries,
  };
}

describe('creating flags', () => {
  it('starts switched off at 0% in both environments', async () => {
    const { created, owner, base } = await setUp();
    const off = { enabled: false, rolloutBps: 0, rules: [], version: 1 };
    expect(created.status).toBe(201);
    expect(created.body.flag).toMatchObject({
      key: 'checkout',
      browserVisible: false,
      environments: { development: off, production: off },
    });
    expect((await owner.get(`${base}/flags`)).body.flags).toHaveLength(1);
  });

  it('allows the same key in another project but not twice in one', async () => {
    const { owner, base } = await setUp();
    const again = await owner.post(`${base}/flags`, { key: 'checkout', name: 'Again' });
    expect([again.status, again.body.error.code]).toEqual([409, 'FLAG_KEY_TAKEN']);
    expect((await setUp()).created.status).toBe(201);
  });

  it.each(['Checkout', 'new checkout', '-a', '', 'a:b', 'a'.repeat(64)])(
    'refuses the key %j',
    async (key) => {
      const { owner, base } = await setUp();
      expect((await owner.post(`${base}/flags`, { key, name: 'X' })).status).toBe(400);
    },
  );
});

describe('releasing', () => {
  it('changes one environment and raises only its version and revision', async () => {
    const { owner, production, revisions } = await setUp();
    const before = await revisions();
    const reply = await owner.patch(production, {
      expectedVersion: 1,
      enabled: true,
      rolloutBps: 1000,
      rules: [rule],
    });
    expect(reply.status).toBe(200);
    expect(reply.body.flag.environments).toMatchObject({
      production: { enabled: true, rolloutBps: 1000, rules: [rule], version: 2 },
      development: { enabled: false, rolloutBps: 0, rules: [], version: 1 },
    });
    const after = await revisions();
    expect(after['production']).toBe((before['production'] ?? 0) + 1);
    expect(after['development']).toBe(before['development']);
  });

  it('refuses a change based on an old version', async () => {
    const { owner, production, flag } = await setUp();
    await owner.patch(production, { expectedVersion: 1, enabled: true });
    const stale = await owner.patch(production, { expectedVersion: 1, rolloutBps: 5000 });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect((await owner.get(flag)).body.flag.environments.production).toMatchObject({
      enabled: true,
      rolloutBps: 0,
      version: 2,
    });
  });

  it('lets exactly one of several simultaneous changes win', async () => {
    const { owner, projectId, production, audit } = await setUp();
    // Hold the row so every request is stuck mid-change, which guarantees they overlap.
    const blocker = await app.pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM flag_configs WHERE project_id = $1 FOR UPDATE', [projectId]);
    const pending = Promise.all(
      [100, 200, 300, 400, 500].map((rolloutBps) =>
        owner.patch(production, { expectedVersion: 1, rolloutBps }),
      ),
    );
    await expect
      .poll(async () => {
        const waiting = await app.pool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        return waiting.rowCount;
      })
      .toBeGreaterThanOrEqual(5);
    await blocker.query('COMMIT');
    blocker.release();

    const statuses = (await pending).map((reply) => reply.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409, 409]);
    const changes = (await audit()).filter((e: any) => e.action === 'flag.configure');
    expect(changes).toHaveLength(1);
  });

  it('ignores a save that changes nothing', async () => {
    const { owner, production, revisions, audit } = await setUp();
    const [revisionsBefore, auditBefore] = [await revisions(), await audit()];
    const reply = await owner.patch(production, { expectedVersion: 1, enabled: false, rules: [] });
    expect(reply.body.flag.environments.production.version).toBe(1);
    expect(await revisions()).toEqual(revisionsBefore);
    expect(await audit()).toEqual(auditBefore);
  });

  it.each([
    ['no change', {}],
    ['over 100%', { rolloutBps: 10_001 }],
    ['negative', { rolloutBps: -1 }],
    ['a fraction', { rolloutBps: 10.5 }],
    ['a rule for nobody', { rules: [{ conditions: [], enabled: true }] }],
    [
      'an unknown operator',
      { rules: [{ conditions: [{ attribute: 'a', operator: 'regex', value: 'x' }], enabled: true }] },
    ],
    [
      'text where a number belongs',
      {
        rules: [
          { conditions: [{ attribute: 'a', operator: 'less_than', value: '5' }], enabled: true },
        ],
      },
    ],
  ])('refuses %s', async (_name, change) => {
    const { owner, production } = await setUp();
    expect((await owner.patch(production, { expectedVersion: 1, ...change })).status).toBe(400);
  });
});

describe('editing and archiving', () => {
  it('edits details, telling SDKs only when visibility changes', async () => {
    const { owner, flag, revisions } = await setUp();
    const before = await revisions();
    const renamed = await owner.patch(flag, { name: 'New name' });
    expect(renamed.body.flag.name).toBe('New name');
    expect(await revisions()).toEqual(before);
    await owner.patch(flag, { browserVisible: true });
    expect((await owner.get(flag)).body.flag).toMatchObject({
      name: 'New name',
      browserVisible: true,
    });
    expect(await revisions()).not.toEqual(before);
  });

  it('hides an archived flag and never frees its key', async () => {
    const { owner, base, flag, production } = await setUp();
    expect((await owner.post(`${flag}/archive`)).status).toBe(204);
    expect((await owner.get(flag)).status).toBe(404);
    expect((await owner.get(`${base}/flags`)).body.flags).toEqual([]);
    expect((await owner.patch(production, { expectedVersion: 1, enabled: true })).status).toBe(404);
    expect((await owner.post(`${flag}/archive`)).status).toBe(404);
    const reuse = await owner.post(`${base}/flags`, { key: 'checkout', name: 'Reuse' });
    expect(reuse.body.error.code).toBe('FLAG_KEY_TAKEN');
  });
});

describe('audit log', () => {
  it('records who changed what, when, and the old and new values', async () => {
    const { owner, production, audit } = await setUp();
    await owner.patch(production, { expectedVersion: 1, enabled: true, rolloutBps: 1000 });
    const entries = await audit();
    expect(entries.map((e: any) => e.action)).toEqual([
      'flag.configure',
      'flag.create',
      'project.create',
    ]);
    expect(entries[0]).toMatchObject({
      actorType: 'user',
      actorName: 'Owner',
      environment: 'production',
      targetId: 'checkout',
      oldValue: { enabled: false, rolloutBps: 0, rules: [], version: 1 },
      newValue: { enabled: true, rolloutBps: 1000, rules: [], version: 2 },
    });
    expect(Date.now() - Date.parse(entries[0].createdAt)).toBeLessThan(60_000);
  });

  it('is read in pages, without gaps or repeats', async () => {
    const { owner, base, flag, audit } = await setUp();
    for (const name of ['A', 'B', 'C']) await owner.patch(flag, { name });
    const all = await audit();
    const seen: unknown[] = [];
    let next = '';
    do {
      const page = (await owner.get(`${base}/audit-log?limit=2${next && `&before=${next}`}`)).body;
      seen.push(...page.entries);
      next = page.nextBefore ?? '';
    } while (next);
    expect(all).toHaveLength(5);
    expect(seen).toEqual(all);
  });

  it('cannot be edited, even with direct database access', async () => {
    const { projectId } = await setUp();
    const statements = [
      `UPDATE audit_log SET action = 'x' WHERE project_id = '${projectId}'`,
      `DELETE FROM audit_log WHERE project_id = '${projectId}'`,
      'TRUNCATE audit_log',
    ];
    for (const sql of statements) {
      await expect(app.pool.query(sql)).rejects.toThrow('cannot be changed or deleted');
    }
  });

  it('undoes the change if its entry cannot be saved', async () => {
    const { owner, projectId, flag, production } = await setUp();
    // Makes audit writes fail for this project only.
    await app.pool.query(
      `ALTER TABLE audit_log ADD CONSTRAINT break_one_project
         CHECK (project_id <> '${projectId}') NOT VALID`,
    );
    try {
      const reply = await owner.patch(production, { expectedVersion: 1, enabled: true });
      expect([reply.status, reply.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
      expect(JSON.stringify(reply.body)).not.toContain('break_one_project');
    } finally {
      await app.pool.query('ALTER TABLE audit_log DROP CONSTRAINT break_one_project');
    }
    expect((await owner.get(flag)).body.flag.environments.production).toMatchObject({
      enabled: false,
      version: 1,
    });
  });
});
