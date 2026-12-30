import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import type pg from 'pg';
import { auditRoutes } from './audit/routes.js';
import { authRoutes } from './auth/routes.js';
import type { Config } from './config.js';
import { flagRoutes } from './flags/routes.js';
import { checkOrigin } from './http/check-origin.js';
import { errorHandler, unknownRoute } from './http/errors.js';
import { createProjectRoute } from './projects/access.js';
import { keyRoutes } from './projects/key-routes.js';
import { projectRoutes } from './projects/routes.js';
import type { RollbackChecker } from './rollback/checker.js';
import { rollbackRoutes } from './rollback/routes.js';
import type { ChangeHub } from './sdk/hub.js';
import { sdkRoutes } from './sdk/routes.js';

/** Builds the app without starting it, so tests can run it on their own database and port. */
export function createApp(
  pool: pg.Pool,
  config: Config,
  hub: ChangeHub,
  checker: RollbackChecker,
): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);

  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals['requestId'] = requestId;
    res.set('X-Request-Id', requestId);
    next();
  });

  // Does not touch the database, so frequent checks do not keep Neon awake.
  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/health/ready', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  const projectRoute = createProjectRoute(pool);
  app.use('/api', checkOrigin(config.dashboardOrigin), express.json({ limit: '100kb' }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/auth', authRoutes(pool, config));
  app.use('/api', projectRoutes(pool, projectRoute));
  app.use('/api', keyRoutes(pool, projectRoute, hub));
  app.use('/api', flagRoutes(pool, projectRoute, hub));
  app.use('/api', rollbackRoutes(pool, projectRoute, checker));
  app.use('/api', auditRoutes(pool, projectRoute));

  app.use('/sdk/v1', express.json({ limit: '300kb' }), sdkRoutes(pool, config, hub, checker));

  app.use(unknownRoute);
  app.use(errorHandler);
  return app;
}
