import pg from 'pg';
import { migrate } from '../src/migrate.js';
import { testDatabaseName, testDatabaseUrl, urlForDatabase } from './database.js';

/** Every run starts from an empty database built by the real migrations. */
export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: urlForDatabase('postgres') });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error('Cannot reach the test database. Start it with: pnpm db:up', { cause: error });
  }
  await admin.query(`DROP DATABASE IF EXISTS ${testDatabaseName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${testDatabaseName}`);
  await admin.end();
  await migrate(testDatabaseUrl, 'up');
}
