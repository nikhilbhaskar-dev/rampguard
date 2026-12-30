import type { Decision } from '@rampguard/evaluator';
import { retryDelay, wait, type Timing } from './backoff.js';

const SEND_EVERY_MS = 2_000;
const SEND_AT_COUNT = 100;
const MAX_BATCH = 500;
/** Beyond this, the oldest events are dropped. Losing metrics beats filling the app's memory. */
const MAX_WAITING = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const EXPOSURE_MEMORY_MS = 60_000;

export interface FlagResult {
  type: 'exposure' | 'success' | 'error';
  flagKey: string;
  flagVersion: number;
  userId: string;
  enabled: boolean;
  /** Only server SDKs know why. The API never tells browsers. */
  reason?: Decision['reason'];
}

/**
 * The answer for one user, which can also report how things went. A result is tied to the answer
 * the user really got, so it still counts for the right group if the flag changes meanwhile.
 */
export class TrackedDecision {
  readonly enabled: boolean;
  readonly #report: (type: 'success' | 'error') => void;

  constructor(enabled: boolean, report: (type: 'success' | 'error') => void) {
    this.enabled = enabled;
    this.#report = report;
  }

  reportSuccess(): void {
    this.#report('success');
  }

  reportError(): void {
    this.#report('error');
  }
}

interface QueuedEvent extends FlagResult {
  id: string;
  occurredAt: string;
}

/** Same as crypto.randomUUID(), which browsers refuse to run on pages without HTTPS. */
function createId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export const canRetry = (status: number): boolean => status >= 500 || status === 429;

/** Collects events and sends them in batches, one batch at a time. */
export class EventQueue {
  private waiting: QueuedEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | undefined;
  private isRefused = false;
  private hasWarnedAboutDrops = false;
  private exposed = new Set<string>();
  private exposedSince = 0;

  constructor(
    private readonly options: {
      url: string;
      sdkKey: string;
      timing: Timing;
      signal: AbortSignal;
      log: (message: string) => void;
    },
  ) {}

  add(result: FlagResult): void {
    if (this.isRefused || this.options.signal.aborted) return;
    if (result.type === 'exposure' && this.isRepeatedExposure(result)) return;
    // The ID is made here, once. Retries repeat it, so the API can tell a retry from a new event.
    this.waiting.push({ ...result, id: createId(), occurredAt: new Date().toISOString() });
    if (this.waiting.length > MAX_WAITING) {
      this.waiting.shift();
      if (!this.hasWarnedAboutDrops) {
        this.hasWarnedAboutDrops = true;
        this.options.log('Rampguard: too many unsent events. Dropping the oldest ones.');
      }
    }
    this.schedule();
  }

  /** Sends what is waiting now. Resolves when done or out of time, and never rejects. */
  async flush(timeoutMs = 2_000): Promise<void> {
    const giveUp = new AbortController();
    const sendAll = async (): Promise<void> => {
      await this.sending;
      while (this.waiting.length > 0 && !giveUp.signal.aborted && !this.options.signal.aborted) {
        await this.sendNext();
      }
    };
    await Promise.race([sendAll(), wait(timeoutMs, giveUp.signal)]);
    giveUp.abort();
  }

  /** For a page that is closing: one last request that the browser finishes in the background. */
  sendBeforeLeaving(): void {
    // Browsers allow only 64 KB for such a request, so send a small batch.
    const batch = this.waiting.splice(0, SEND_AT_COUNT);
    if (batch.length > 0) this.post(batch, { keepalive: true }).catch(() => undefined);
  }

  /** The same user seeing the same flag again within a minute adds nothing. */
  private isRepeatedExposure({ flagKey, flagVersion, userId }: FlagResult): boolean {
    const now = Date.now();
    if (now - this.exposedSince > EXPOSURE_MEMORY_MS || this.exposed.size >= MAX_WAITING) {
      this.exposed.clear();
      this.exposedSince = now;
    }
    const key = JSON.stringify([flagKey, flagVersion, userId]);
    if (this.exposed.has(key)) return true;
    this.exposed.add(key);
    return false;
  }

  private schedule(): void {
    if (this.sending || this.waiting.length === 0) return;
    if (this.waiting.length >= SEND_AT_COUNT) {
      clearTimeout(this.timer);
      this.timer = undefined;
      void this.sendNext();
    } else {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        if (!this.sending) void this.sendNext();
      }, SEND_EVERY_MS);
    }
  }

  private sendNext(): Promise<void> {
    this.sending ??= this.deliver(this.waiting.splice(0, MAX_BATCH)).finally(() => {
      this.sending = undefined;
      this.schedule();
    });
    return this.sending;
  }

  /** Keeps trying the same batch until it is stored, refused for good, or the client closes. */
  private async deliver(batch: QueuedEvent[]): Promise<void> {
    const { signal, timing, log } = this.options;
    if (batch.length === 0) return;
    for (let failures = 0; !signal.aborted; failures += 1) {
      try {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        const response = await this.post(batch, { signal: AbortSignal.any([signal, timeout]) });
        if (response.ok) return;
        if (!canRetry(response.status)) {
          log(`Rampguard: events were refused (status ${String(response.status)}).`);
          if (response.status === 401) {
            this.isRefused = true; // the key is revoked, so later events would fail too
            this.waiting = [];
          }
          return;
        }
      } catch {
        // No reply. The API may have stored the batch anyway, which the repeated IDs make harmless.
      }
      await wait(retryDelay(failures, timing), signal);
    }
  }

  private post(batch: QueuedEvent[], init: RequestInit): Promise<Response> {
    return fetch(this.options.url, {
      ...init,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.options.sdkKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ events: batch }),
    });
  }
}
