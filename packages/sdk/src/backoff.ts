export interface Timing {
  /** Wait before the first retry. Doubles after each further failure. */
  firstRetryMs: number;
  maxRetryMs: number;
  /** The API sends a heartbeat every 25 s. Longer silence means the connection is dead. */
  silenceMs: number;
}

export const defaultTiming: Timing = {
  firstRetryMs: 1_000,
  maxRetryMs: 30_000,
  silenceMs: 60_000,
};

/**
 * 1 s, 2 s, 4 s and so on, each shortened by a random amount of up to half. Without the
 * randomness, every client would return at the same instant and could knock the API over again.
 */
export function retryDelay(failures: number, timing: Timing, random = Math.random): number {
  const full = Math.min(timing.maxRetryMs, timing.firstRetryMs * 2 ** failures);
  return full * (0.5 + random() / 2);
}

/** Waits, but stops waiting as soon as the signal fires. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
    if (signal.aborted) finish();
  });
}
