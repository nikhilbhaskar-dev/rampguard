import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { RollbackChecker } from './rollback/checker.js';
import { deleteOldEvents } from './sdk/events.js';
import { ChangeHub } from './sdk/hub.js';

const config = loadConfig(process.env);
const pool = createPool(config.databaseUrl);

const hub = new ChangeHub(pool);
const checker = new RollbackChecker(pool, hub);
const server = createApp(pool, config, hub, checker).listen(config.port, (error?: Error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${String(config.port)}`);
});

const logFailure = (task: string) => (error: unknown) => {
  console.error(`${task} failed:`, error);
};
checker.start().catch(logFailure('Starting the rollback checker'));

const cleanUp = (): void => {
  deleteOldEvents(pool).catch(logFailure('Deleting old events'));
};
cleanUp();
const cleanUpTimer = setInterval(cleanUp, 24 * 60 * 60 * 1000);

/** Finishes work already in progress, then closes the database connections. */
function shutDown(): void {
  clearInterval(cleanUpTimer);
  hub.closeAll(); // SDKs keep their last known flags and reconnect to the new process
  server.close(() => {
    void checker.stop().then(() => pool.end());
  });
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
