import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from './errors.js';

export const MINUTE = 60_000;

/** Counts are kept in memory, which is correct for one API server only. */
export function limiter(options: {
  windowMs: number;
  limit: number;
  key: (req: Request) => string;
  onlyFailures?: boolean;
}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    skipSuccessfulRequests: options.onlyFailures ?? false,
    keyGenerator: options.key,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: () => {
      throw new AppError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Please try again later.');
    },
  });
}

// The helper groups an IPv6 network together, since one visitor can own billions of addresses.
export const ipKey = (req: Request): string => ipKeyGenerator(req.ip ?? 'unknown');
