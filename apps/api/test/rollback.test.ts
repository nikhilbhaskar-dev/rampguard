import { randomUUID } from 'node:crypto';
import { RampguardClient } from '@rampguard/sdk/node';
import { describe, expect, it, vi } from 'vitest';
import { RollbackChecker } from '../src/rollback/checker.js';
import { deleteOldEvents } from '../src/sdk/events.js';
import { ChangeHub } from '../src/sdk/hub.js';
import { startApp, unlimited } from './helpers.js';

const app = await startApp();

const policy = { enabled: true, windowMinutes: 15, minUsersPerGroup: 20, minIncreaseBps: 500 };

type Event = Record<string, unknown>;
const event = (userId: string, change: Event = {}): Event => ({
  id: randomUUID(),
  type: 'success',
  flagKey: 'checkout',
  flagVersion: 2,
  userId,
  enabled: true,
  reason: 'ROLLOUT',
  occurredAt: new Date().toISOString(),
  ...change,
});

/** 40 users in each group. By default the feature is badly broken. */
const crowd = (errorsOn = 30, errorsOff = 1, change: Event = {}): Event[] =>
  Array.from({ length: 80 }, (_, n) => {
    const enabled = n < 40;
    const failed = enabled ? n < errorsOn : n - 40 < errorsOff;
    return event(`u${String(n)}`, { enabled, type: failed ? 'error' : 'success', ...change });
  });

/** A project whose flag is on at 50%, at version 2. */
async function setUp() {
  const owner = await app.signUp('Owner');
  const projectId = await app.createProject(owner);
  const base = `/api/projects/${projectId}`;
  const environment = `${base}/flags/checkout/environments/production`;
  await owner.post(`${base}/flags`, { key: 'checkout', name: 'Checkout', browserVisible: true });
  await owner.request('PUT', `${environment}/rollback-policy`, policy);
  await owner.patch(environment, { expectedVersion: 1, enabled: true, rolloutBps: 5000 });
  const createKey = async (kind: string): Promise<string> => {
    const path = `${base}/environments/production/keys`;
    return (await owner.post(path, { name: kind, kind })).body.secret;
  };
  const key = await createKey('server');
  const send = (events: Event[], secret = key) =>
    app.client().request('POST', '/sdk/v1/events', { events }, { authorization: `Bearer ${secret}` });
  const state = async () => {
    const [flag, rollbacks, metrics, audit] = await Promise.all([
      owner.get(`${base}/flags/checkout`),
      owner.get(`${environment}/rollbacks`),
      owner.get(`${environment}/metrics`),
      owner.get(`${base}/audit-log`),
    ]);
    return {
      flag: flag.body.flag.environments.production,
      rollbacks: rollbacks.body.rollbacks,
      metrics: metrics.body,
      audit: audit.body.entries.filter((entry: any) => entry.action === 'flag.roll_back'),
    };
  };
  return { owner, projectId, base, environment, key, createKey, send, state };
}

describe('receiving events', () => {
  it('counts a repeated batch once, even when copies arrive together', async () => {
    const { send, state } = await setUp();
    const events = crowd();
    const replies = await Promise.all([send(events), send(events), send(events)]);
    const total = (name: string) => replies.reduce((sum, reply) => sum + Number(reply.body[name]), 0);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200]);
    expect([total('accepted'), total('duplicates')]).toEqual([80, 160]);

    // Retries may also mix old events with new ones, or repeat one within a batch.
    const extra = event('new-user');
    const mixed = await send([...events.slice(0, 10), extra, extra]);
    expect(mixed.body).toEqual({ accepted: 1, duplicates: 11, rejected: [] });
    expect((await state()).metrics.comparison).toMatchObject({
      usersOn: 41,
      errorsOn: 30,
      usersOff: 40,
      errorsOff: 1,
    });
  });

  it('counts users, not requests', async () => {
    const { send, state } = await setUp();
    await send([
      ...Array.from({ length: 50 }, () => event('retrying-user', { type: 'error' })),
      event('retrying-user'),
      event('happy-user'),
    ]);
    expect((await state()).metrics.comparison).toMatchObject({ usersOn: 2, errorsOn: 1 });
  });

  it('saves the good events when some flags are unknown', async () => {
    const { send } = await setUp();
    const stranger = event('u1', { flagKey: 'never-existed' });
    const reply = await send([event('u1'), stranger]);
    expect(reply.body).toEqual({
      accepted: 1,
      duplicates: 0,
      rejected: [{ id: stranger['id'], reason: 'UNKNOWN_FLAG' }],
    });
  });

  it('refuses bad batches, bad keys and oversized bodies', async () => {
    const { send } = await setUp();
    expect((await send([])).status).toBe(400);
    expect((await send(Array.from({ length: 501 }, () => event('u')))).status).toBe(400);
    expect((await send([event('u', { type: 'panic' })])).status).toBe(400);
    expect((await send([event('u')], 'rg_srv_wrong')).status).toBe(401);
    expect((await send([event('x'.repeat(400_000))])).status).toBe(413);
    expect((await send(Array.from({ length: 500 }, () => event('x'.repeat(200))))).status).toBe(200);
  });

  it('never stores a user ID as it was sent', async () => {
    const { send, projectId } = await setUp();
    await send([event('asha@example.com')]);
    const stored = await app.pool.query(
      `SELECT v.* FROM events v JOIN flags f ON f.id = v.flag_id WHERE f.project_id = $1`,
      [projectId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0].user_hash).toHaveLength(32);
    expect(JSON.stringify(stored.rows)).not.toContain('asha');
  });

  it('limits each key separately', async () => {
    const limited = await startApp({ rateLimits: { ...unlimited, eventBatchesPerKey: 2 } });
    const { key, createKey } = await setUp();
    const other = await createKey('server');
    const send = async (secret: string) => {
      const headers = { authorization: `Bearer ${secret}` };
      const body = { events: [event('u')] };
      return (await limited.client().request('POST', '/sdk/v1/events', body, headers)).status;
    };
    expect([await send(key), await send(key), await send(key)]).toEqual([200, 200, 429]);
    expect(await send(other)).toBe(200);
  });

  it('deletes only events older than 7 days', async () => {
    const { send, projectId } = await setUp();
    await send([event('old'), event('new')]);
    const where = `flag_id IN (SELECT id FROM flags WHERE project_id = '${projectId}')`;
    await app.pool.query(
      `UPDATE events SET received_at = now() - interval '8 days'
        WHERE event_id = (SELECT event_id FROM events WHERE ${where} LIMIT 1)`,
    );
    await deleteOldEvents(app.pool);
    expect((await app.pool.query(`SELECT 1 FROM events WHERE ${where}`)).rowCount).toBe(1);
  });
});

describe('automatic rollback', () => {
  it('switches the flag off, records why, and tells connected SDKs', async () => {
    const { key, send, state } = await setUp();
    const client = new RampguardClient({ apiUrl: app.baseUrl, sdkKey: key });
    try {
      await client.ready();
      const included = Array.from({ length: 50 }, (_, n) => ({ id: String(n) })).find((user) =>
        client.isEnabled('checkout', user),
      );
      if (!included) throw new Error('Nobody is included at 50%');

      await send(crowd());
      expect((await state()).flag.enabled).toBe(true);
      await app.checker.checkNow();

      await vi.waitFor(() => {
        expect(client.isEnabled('checkout', included)).toBe(false);
      });
    } finally {
      client.close();
    }
    const { flag, rollbacks, audit } = await state();
    // The percentage stays, so a person can see what was running and switch it back on.
    expect(flag).toMatchObject({ enabled: false, rolloutBps: 5000, version: 3 });
    expect(flag.rolledBackAt).toEqual(expect.any(String));
    expect(rollbacks).toHaveLength(1);
    expect(rollbacks[0]).toMatchObject({ configVersion: 2, usersOn: 40, errorsOn: 30, errorsOff: 1 });
    expect(rollbacks[0].reason).toContain('75.0% of users with the feature had errors (30 of 40)');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: 'system',
      actorName: null,
      oldValue: { enabled: true, version: 2 },
      newValue: { enabled: false, version: 3, reason: rollbacks[0].reason },
    });
  });

  it('happens once, even if several checkers run at the same moment', async () => {
    const { projectId, send, state } = await setUp();
    await send(crowd());
    const ids = await app.pool.query<{ flagId: string; environmentId: string }>(
      `SELECT c.flag_id AS "flagId", c.environment_id AS "environmentId"
         FROM flag_configs c WHERE c.project_id = $1 AND c.enabled`,
      [projectId],
    );
    const target = ids.rows[0];
    if (!target) throw new Error('No live flag');

    // Hold the row, so that every checker has already measured and decided before any can write.
    const blocker = await app.pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM environments WHERE id = $1 FOR UPDATE', [target.environmentId]);
    const hub = new ChangeHub(app.pool);
    const checks = Promise.all(
      Array.from({ length: 4 }, () => {
        const checker = new RollbackChecker(app.pool, hub);
        checker.noteResults(target);
        return checker.checkNow();
      }),
    );
    await expect
      .poll(async () => {
        const waiting = await app.pool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        return waiting.rowCount;
      })
      .toBeGreaterThanOrEqual(4);
    await blocker.query('COMMIT');
    blocker.release();
    await checks;
    hub.closeAll();

    const { flag, rollbacks, audit } = await state();
    expect([flag.version, rollbacks.length, audit.length]).toEqual([3, 1, 1]);
  });

  it('leaves the flag alone if someone changes it while the check is running', async () => {
    const { projectId, send, state } = await setUp();
    await send(crowd());
    const blocker = await app.pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM environments WHERE project_id = $1 FOR UPDATE', [projectId]);
    const check = app.checker.checkNow(); // measures version 2, decides, then has to wait
    await expect
      .poll(async () => {
        const waiting = await app.pool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%FROM environments%'`,
        );
        return waiting.rowCount;
      })
      .toBeGreaterThanOrEqual(1);
    await blocker.query(
      'UPDATE flag_configs SET version = 3, rollout_bps = 100 WHERE project_id = $1 AND enabled',
      [projectId],
    );
    await blocker.query('COMMIT');
    blocker.release();
    await check;
    const { flag, rollbacks } = await state();
    expect(flag).toMatchObject({ enabled: true, version: 3 });
    expect(rollbacks).toEqual([]);
  });

  it('starts fresh after someone switches the flag back on', async () => {
    const { owner, environment, send, state } = await setUp();
    await send(crowd());
    await app.checker.checkNow();
    await owner.patch(environment, { expectedVersion: 3, enabled: true });

    await send(crowd()); // late results from the old version
    await app.checker.checkNow();
    expect((await state()).flag).toMatchObject({ enabled: true, version: 4, rolledBackAt: null });

    await send(crowd(30, 1, { flagVersion: 4 }));
    await app.checker.checkNow();
    const { flag, rollbacks } = await state();
    expect(flag.enabled).toBe(false);
    expect(rollbacks.map((r: any) => r.configVersion)).toEqual([4, 2]);
  });

  it.each<[string, Event[]]>([
    ['both groups fail equally', crowd(30, 30)],
    ['too few users reported', crowd().filter((_, n) => n % 40 < 19)],
    ['the errors came from testers matched by a rule', crowd(30, 1, { reason: 'RULE_MATCH' })],
    ['users only saw the feature, without a result', crowd(0, 0, { type: 'exposure' })],
  ])('does nothing when %s', async (_name, events) => {
    const { send, state } = await setUp();
    await send(events);
    await app.checker.checkNow();
    expect((await state()).flag.enabled).toBe(true);
  });

  it('ignores browser events but shows them', async () => {
    const { createKey, send, state } = await setUp();
    const fakes = crowd(30, 1, { reason: undefined });
    expect((await send(fakes, await createKey('browser'))).body.accepted).toBe(80);
    // Claiming a reason must not help either.
    await send(crowd(), await createKey('browser'));
    await app.checker.checkNow();
    const { flag, metrics } = await state();
    expect(flag.enabled).toBe(true);
    expect(metrics.comparison.usersOn).toBe(0);
    expect(metrics.browser).toEqual({ users: 40, withErrors: 30 });
  });

  it('ignores results older than the window', async () => {
    const { projectId, send, state } = await setUp();
    await send(crowd());
    await app.pool.query(
      `UPDATE events SET received_at = now() - interval '16 minutes'
        WHERE flag_id IN (SELECT id FROM flags WHERE project_id = $1)`,
      [projectId],
    );
    await app.checker.checkNow();
    expect((await state()).flag.enabled).toBe(true);
  });

  it('obeys the policy, and checks again as soon as it changes', async () => {
    const { owner, environment, send, state } = await setUp();
    const setPolicy = (change: object) =>
      owner.request('PUT', `${environment}/rollback-policy`, { ...policy, ...change });
    await setPolicy({ enabled: false });
    await send(crowd());
    await app.checker.checkNow();
    expect((await state()).flag).toMatchObject({ enabled: true, version: 2 });

    expect((await setPolicy({ minUsersPerGroup: 5 })).status).toBe(400);
    await setPolicy({ enabled: true });
    await app.checker.checkNow();
    expect((await state()).flag.enabled).toBe(false);
  });

  it('looks at live flags after a restart, and tries again after a failure', async () => {
    const { send, state } = await setUp();
    await send(crowd());
    const hub = new ChangeHub(app.pool);
    const restarted = new RollbackChecker(app.pool, hub);
    await restarted.start();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = vi.spyOn(app.pool, 'query').mockRejectedValue(new Error('database is down'));
    await restarted.checkNow();
    failing.mockRestore();
    log.mockRestore();
    expect((await state()).flag.enabled).toBe(true);
    await restarted.checkNow();
    expect((await state()).flag.enabled).toBe(false);
    await restarted.stop();
    hub.closeAll();
  });
});

describe('metrics', () => {
  it('chart every version, while the comparison covers only the current one', async () => {
    const { owner, environment, send, state } = await setUp();
    await send(crowd(4, 2));
    await owner.patch(environment, { expectedVersion: 2, rolloutBps: 6000 });
    await send([event('u1', { flagVersion: 3, type: 'exposure' })]);
    const { metrics } = await state();
    expect(metrics.comparison).toMatchObject({ usersOn: 0, usersOff: 0, hasEnoughUsers: false });
    expect(metrics.reach).toEqual({ on: 1, total: 1 });
    const sum = (name: string) => metrics.series.reduce((n: number, p: any) => n + Number(p[name]), 0);
    expect([sum('usersOn'), sum('errorsOn'), sum('errorsOff')]).toEqual([40, 4, 2]);
  });
});

describe('demo reset', () => {
  it('restores the demo project, and exists nowhere else', async () => {
    const { owner, projectId, base, send, state } = await setUp();
    expect((await owner.post(`${base}/demo-reset`)).status).toBe(404);
    await app.pool.query('UPDATE projects SET is_demo = true WHERE id = $1', [projectId]);
    await send(crowd());
    await app.checker.checkNow();
    expect((await owner.post(`${base}/demo-reset`)).status).toBe(204);
    expect((await state()).flag).toMatchObject({
      enabled: false,
      rolloutBps: 0,
      rolledBackAt: null,
      policy: { enabled: true, windowMinutes: 5, minUsersPerGroup: 50, minIncreaseBps: 500 },
    });
  });
});
