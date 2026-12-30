import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

/** Applies every pending migration, or undoes only the latest one. */
export async function migrate(
  databaseUrl: string,
  direction: 'up' | 'down',
  log: (message: string) => void = () => undefined,
): Promise<string[]> {
  const migrations = await runner({
    databaseUrl,
    direction,
    dir: fileURLToPath(new URL('../migrations', import.meta.url)),
    migrationsTable: 'schema_migrations',
    log,
    ...(direction === 'down' ? { count: 1 } : {}),
  });
  return migrations.map((migration) => migration.name);
}
