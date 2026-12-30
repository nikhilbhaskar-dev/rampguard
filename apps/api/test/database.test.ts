import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/migrate.js';
import { testDatabaseName, urlForDatabase } from './database.js';
import { startApp } from './helpers.js';

describe('migrations', () => {
  it('can be undone completely and applied again', async () => {
    const name = `${testDatabaseName}_migrations`;
    const admin = new pg.Client({ connectionString: urlForDatabase('postgres') });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
    try {
      const url = urlForDatabase(name);
      const applied = await migrate(url, 'up');
      expect(applied.length).toBeGreaterThan(0);
      expect(await migrate(url, 'up')).toEqual([]);
      for (const migration of applied.toReversed()) {
        expect(await migrate(url, 'down')).toEqual([migration]);
      }
      expect(await migrate(url, 'up')).toEqual(applied);
    } finally {
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    }
  });
});

describe('database rules', () => {
  it("cannot join one project's flag to another project's environment", async () => {
    const app = await startApp();
    const owner = await app.signUp();
    const [first, second] = [await app.createProject(owner), await app.createProject(owner)];
    await owner.post(`/api/projects/${first}/flags`, { key: 'a', name: 'A' });
    const insert = app.pool.query(
      `INSERT INTO flag_configs (flag_id, environment_id, project_id)
       SELECT f.id, e.id, f.project_id FROM flags f, environments e
        WHERE f.project_id = $1 AND e.project_id = $2`,
      [first, second],
    );
    await expect(insert).rejects.toThrow('foreign key');
  });
});

describe('settings', () => {
  const valid = {
    DATABASE_URL: 'postgres://secret-value@localhost/x',
    DASHBOARD_ORIGIN: 'https://example.com',
    ALLOW_SIGNUP: 'false',
    EVENT_USER_SECRET: 'x'.repeat(32),
  };

  it('reads "false" as false', () => {
    expect(loadConfig(valid).allowSignup).toBe(false);
  });

  it('refuses the public example secret in production', () => {
    const example = { ...valid, EVENT_USER_SECRET: 'local-only-'.repeat(4) };
    expect(() => loadConfig(example)).not.toThrow();
    expect(() => loadConfig({ ...example, NODE_ENV: 'production' })).toThrow('EVENT_USER_SECRET');
  });

  it('explains what is wrong without printing values', () => {
    const load = () => loadConfig({ ...valid, DASHBOARD_ORIGIN: 'https://example.com/', PORT: 'x' });
    expect(load).toThrow(/PORT[\s\S]*DASHBOARD_ORIGIN/);
    expect(load).not.toThrow('secret-value');
  });
});
