import { retryDelay, wait, type Timing } from './backoff.js';
import { SseParser, type SseEvent } from './sse-parser.js';

/**
 * connecting: first attempt. live: receiving updates. reconnecting: using the last known flags.
 * unauthorized: the API refused the key, so we stopped trying. closed: you called close().
 */
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'unauthorized' | 'closed';

export interface StreamOptions {
  url: string;
  sdkKey: string;
  timing: Timing;
  signal: AbortSignal;
  /** If this throws, the connection is treated as broken and opened again. */
  onEvent: (event: SseEvent) => void;
  /** Called at the start of every connection attempt. */
  onAttempt?: () => void;
  onStatus: (status: ConnectionStatus) => void;
}

/**
 * Keeps one event stream open until the signal fires, reconnecting whenever it breaks.
 *
 * Uses fetch rather than the built-in EventSource, which cannot send an Authorization header.
 * The key would have to go in the URL, where it ends up in server logs.
 */
export async function keepStreamOpen(options: StreamOptions): Promise<void> {
  const { timing, signal, onStatus } = options;
  let failures = 0;
  // A function, because the signal can fire during any await, which TypeScript cannot see.
  const isClosed = (): boolean => signal.aborted;

  while (!isClosed()) {
    const attempt = new AbortController();
    const stopAttempt = (): void => {
      attempt.abort();
    };
    signal.addEventListener('abort', stopAttempt);
    let silence = setTimeout(stopAttempt, timing.silenceMs);
    options.onAttempt?.();

    try {
      const response = await fetch(options.url, {
        headers: { Authorization: `Bearer ${options.sdkKey}` },
        cache: 'no-store',
        signal: attempt.signal,
      });
      if (response.status === 401) {
        onStatus('unauthorized');
        return;
      }
      if (!response.ok || response.body === null) {
        throw new Error(`Stream answered ${String(response.status)}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(silence);
        silence = setTimeout(stopAttempt, timing.silenceMs);
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          options.onEvent(event);
          failures = 0;
          onStatus('live');
        }
      }
    } catch {
      // Every failure has the same answer: wait, then connect again.
    } finally {
      clearTimeout(silence);
      signal.removeEventListener('abort', stopAttempt);
      stopAttempt();
    }

    if (isClosed()) return;
    onStatus('reconnecting');
    await wait(retryDelay(failures, timing), signal);
    failures += 1;
  }
}
