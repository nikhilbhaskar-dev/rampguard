import { evaluate, type BrowserFlags } from '@rampguard/evaluator';
import { Router, type RequestHandler } from 'express';
import type pg from 'pg';
import type { Config } from '../config.js';
import { eventBatchSchema, evaluateRequestSchema } from '../contracts.js';
import { AppError } from '../http/errors.js';
import { ipKey, limiter, MINUTE } from '../http/rate-limit.js';
import type { RollbackChecker } from '../rollback/checker.js';
import { storeEvents } from './events.js';
import type { ChangeHub } from './hub.js';
import { requireSdkKey, type SdkKey } from './keys.js';
import { loadSnapshot } from './snapshot.js';

/** Any website may call the SDK API. That is safe because it never uses cookies. */
const allowAnyWebsite: RequestHandler = (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  if (req.method !== 'OPTIONS') {
    next();
    return;
  }
  res.set({
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Max-Age': '86400',
  });
  res.status(204).end();
};

export function sdkRoutes(
  pool: pg.Pool,
  config: Config,
  hub: ChangeHub,
  checker: RollbackChecker,
): Router {
  const router = Router();
  router.use(allowAnyWebsite);

  const limitStream = limiter({
    windowMs: MINUTE,
    limit: config.rateLimits.streamPerIp,
    key: ipKey,
  });
  const limitEvaluate = limiter({
    windowMs: MINUTE,
    limit: config.rateLimits.evaluatePerIp,
    key: ipKey,
  });

  router.get('/stream', limitStream, async (req, res) => {
    const key = await requireSdkKey(pool, req);
    // Start listening BEFORE reading, so a change made in between is not missed.
    const stream = hub.open(key, res);
    try {
      await requireSdkKey(pool, req); // it may have been revoked just before we started listening
      if (key.kind === 'browser') {
        stream.send('changed', {});
      } else {
        const options = { onlyBrowserVisible: false };
        stream.send('snapshot', await loadSnapshot(pool, key.environmentId, options));
      }
    } catch (error) {
      // The reply has already started, so an error status is impossible. The SDK will reconnect.
      if (!(error instanceof AppError)) console.error('Could not start an SDK stream:', error);
      stream.close();
    }
  });

  router.post('/evaluate', limitEvaluate, async (req, res) => {
    const key = await requireSdkKey(pool, req);
    if (key.kind !== 'browser') {
      throw new AppError(403, 'WRONG_KEY_KIND', 'Use a browser key here. Server keys use /stream.');
    }
    const { user } = evaluateRequestSchema.parse(req.body);
    const snapshot = await loadSnapshot(pool, key.environmentId, { onlyBrowserVisible: true });
    // Only on/off and the version leave the server. Not the reason, which would hint at rules.
    const flags = Object.fromEntries(
      snapshot.flags.map((flag) => [
        flag.key,
        { enabled: evaluate(flag, user).enabled, version: flag.version },
      ]),
    );
    res.set('Cache-Control', 'no-store');
    res.json({ revision: snapshot.revision, flags } satisfies BrowserFlags);
  });

  // The key is checked first, so made-up keys cannot use up a real customer's limit. Browser keys
  // are public, so those are also limited per visitor: one person cannot block everyone else.
  const checkEventKey: RequestHandler = async (req, res, next) => {
    res.locals['sdkKey'] = await requireSdkKey(pool, req);
    next();
  };
  const limitEvents = limiter({
    windowMs: MINUTE,
    limit: config.rateLimits.eventBatchesPerKey,
    key: (req) => {
      const key = req.res?.locals['sdkKey'] as SdkKey;
      return key.kind === 'server' ? key.id : `${key.id}|${ipKey(req)}`;
    },
  });

  router.post('/events', checkEventKey, limitEvents, async (req, res) => {
    const key = res.locals['sdkKey'] as SdkKey;
    const { events } = eventBatchSchema.parse(req.body);
    const { flagsWithResults, ...result } = await storeEvents(
      pool,
      key,
      events,
      config.eventUserSecret,
    );
    if (key.kind === 'server') {
      for (const flagId of flagsWithResults) {
        checker.noteResults({ flagId, environmentId: key.environmentId });
      }
    }
    res.json(result); // sent only after the insert is committed, so success means "stored"
  });

  return router;
}
