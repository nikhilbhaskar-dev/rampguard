import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z } from 'zod';

/** An expected failure whose message is safe to show to the caller. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Not found.');

export const unknownRoute: RequestHandler = () => {
  throw notFound();
};

const readField = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

/** Text that Postgres cannot store, such as a zero byte. The caller's mistake, not ours. */
const badTextCodes = new Set<unknown>(['22021', '22P05']);

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const requestId = String(res.locals['requestId']);
  const send = (status: number, code: string, message: string, fields?: unknown): void => {
    res.status(status).json({ error: { code, message, requestId, ...(fields ? { fields } : {}) } });
  };

  if (error instanceof AppError) {
    send(error.status, error.code, error.message);
  } else if (error instanceof z.ZodError) {
    const fields = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    send(400, 'VALIDATION_FAILED', 'Some fields are not valid.', fields);
  } else if (readField(error, 'type') === 'entity.too.large') {
    send(413, 'BODY_TOO_LARGE', 'The request body is too large.');
  } else if (readField(error, 'status') === 400 || badTextCodes.has(readField(error, 'code'))) {
    send(400, 'BAD_REQUEST', 'The request could not be read.');
  } else {
    // Log the details, but tell the caller only the ID needed to find them.
    console.error(`Request ${requestId} failed:`, error);
    send(500, 'INTERNAL_ERROR', 'Something went wrong on our side.');
  }
};
