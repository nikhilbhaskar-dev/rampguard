import type { BrowserFlags, User } from '@rampguard/evaluator';
import { retryDelay, wait } from './backoff.js';
import { ClientBase, type ClientOptions } from './client-base.js';
import { canRetry, TrackedDecision } from './events.js';
import { keepStreamOpen } from './stream.js';

export type { ClientOptions } from './client-base.js';
export type { ConnectionStatus } from './stream.js';
export type { TrackedDecision } from './events.js';
export type { User } from '@rampguard/evaluator';

export interface BrowserClientOptions extends ClientOptions {
  user: User;
}

/**
 * For web pages. The API decides and sends back only on or off, so targeting rules never reach
 * the browser. The evaluator is not even included in this file's code.
 */
export class RampguardBrowserClient extends ClientBase {
  private flags: BrowserFlags['flags'] = {};
  private user: User;
  private refreshing = new AbortController();

  constructor(options: BrowserClientOptions) {
    super(options);
    this.user = options.user;
    void keepStreamOpen({
      url: `${this.baseUrl}/stream`,
      sdkKey: options.sdkKey,
      timing: this.timing,
      signal: this.closing.signal,
      // "changed" carries no details. It also arrives at the start of every connection.
      onEvent: ({ event }) => {
        if (event === 'changed') void this.refresh();
      },
      onStatus: (status) => {
        this.setStatus(status);
      },
    });
    // The last chance to send. A closed page never runs its two-second timer.
    if (typeof window !== 'undefined') {
      window.addEventListener(
        'pagehide',
        () => {
          this.events.sendBeforeLeaving();
        },
        { signal: this.closing.signal },
      );
    }
  }

  /**
   * Gives the answer and records that this user saw it. The dashboard shows browser results, but
   * they never cause a rollback: a browser key is public, so anyone could send fake errors.
   */
  evaluate(flagKey: string, defaultValue = false): TrackedDecision {
    const flag = Object.hasOwn(this.flags, flagKey) ? this.flags[flagKey] : undefined;
    const enabled = flag?.enabled ?? defaultValue;
    const userId = this.user.id;
    const record = (type: 'exposure' | 'success' | 'error'): void => {
      if (flag === undefined || !userId) return;
      this.events.add({ type, flagKey, flagVersion: flag.version, userId, enabled });
    };
    record('exposure');
    return new TrackedDecision(enabled, record);
  }

  /** Only looks. Sends no events. */
  isEnabled(flagKey: string, defaultValue = false): boolean {
    return Object.hasOwn(this.flags, flagKey)
      ? (this.flags[flagKey]?.enabled ?? defaultValue)
      : defaultValue;
  }

  /** Call when someone signs in or out. Flags reset to defaults until the new answers arrive. */
  setUser(user: User): void {
    this.user = user;
    this.flags = {}; // never show one person another person's flags
    void this.refresh();
    this.flagsReset();
  }

  /** Asks the API for this user's answers, retrying until it works or a newer refresh starts. */
  private async refresh(): Promise<void> {
    // Cancelling the previous request means a slow old answer can never replace a newer one.
    this.refreshing.abort();
    const current = new AbortController();
    this.refreshing = current;
    const signal = AbortSignal.any([current.signal, this.closing.signal]);
    const isCancelled = (): boolean => signal.aborted;

    for (let failures = 0; !isCancelled(); failures += 1) {
      try {
        const response = await fetch(`${this.baseUrl}/evaluate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.options.sdkKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ user: this.user }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.timing.silenceMs)]),
        });
        if (response.ok) {
          const answer = (await response.json()) as BrowserFlags;
          if (isCancelled()) return;
          this.flags = answer.flags;
          this.flagsArrived();
          return;
        }
        // 4xx means the request itself is wrong, so repeating it cannot help. 429 can.
        if (!canRetry(response.status)) {
          this.log(`Rampguard: could not load flags (status ${String(response.status)}).`);
          return;
        }
      } catch {
        // Network failure or timeout. Try again below.
      }
      await wait(retryDelay(failures, this.timing), signal);
    }
  }
}
