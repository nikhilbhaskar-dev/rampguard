import type { RequestHandler } from 'express';
import { AppError } from './errors.js';

const readOnlyMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Stops another website from making changes using a visitor's login cookie (CSRF).
 * Browsers always send Origin with cross-site writes, and page scripts cannot fake it.
 * Tools such as curl send none, but they also have no logged-in browser to abuse.
 */
export function checkOrigin(dashboardOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (!readOnlyMethods.has(req.method) && origin !== undefined && origin !== dashboardOrigin) {
      throw new AppError(403, 'WRONG_ORIGIN', 'This request came from an unexpected website.');
    }
    next();
  };
}
