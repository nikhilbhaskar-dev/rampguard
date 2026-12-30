/**
 * Used only by the Playwright demo test. Builds an empty database, adds the demo project, and
 * starts the API. global-setup refuses any database that is not local and named "..._test".
 */
import setup from './global-setup.js';

await setup();
await import('../src/seed-demo-cli.js');
await import('../src/server.js');
