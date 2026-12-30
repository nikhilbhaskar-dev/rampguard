import { migrate } from './migrate.js';

const direction = process.argv[2];
const databaseUrl = process.env['DATABASE_URL'];
if (direction !== 'up' && direction !== 'down') throw new Error('Usage: migrate up | down');
if (!databaseUrl) throw new Error('DATABASE_URL is not set');

const names = await migrate(databaseUrl, direction);
console.log(names.length > 0 ? `Migrated ${direction}: ${names.join(', ')}` : 'Nothing to migrate');
