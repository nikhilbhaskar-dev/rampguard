import { evaluate, type FlagSnapshot, type Reason, type User } from '@rampguard/evaluator';
import { ClientBase, type ClientOptions } from './client-base.js';
import { TrackedDecision } from './events.js';
import { keepStreamOpen } from './stream.js';

export type { ClientOptions } from './client-base.js';
export type { ConnectionStatus } from './stream.js';
export type { TrackedDecision } from './events.js';
export type { Reason, User } from '@rampguard/evaluator';

/** A decision from the server SDK, which also knows why. */
export interface ServerDecision extends TrackedDecision {
  readonly reason: Reason;
}

function parseSnapshot(data: string): FlagSnapshot {
  const value = JSON.parse(data) as Partial<FlagSnapshot> | null;
  if (typeof value?.revision !== 'number' || !Array.isArray(value.flags)) {
    throw new Error('Not a flag snapshot');
  }
  return value as FlagSnapshot;
}

/**
 * For servers. Keeps all flags in memory, so every decision is instant and works offline.
 * Create one per process and share it. Never use it in a browser: it receives targeting rules.
 */
export class RampguardClient extends ClientBase {
  private flags = new Map<string, FlagSnapshot['flags'][number]>();
  private revision = 0;

  constructor(options: ClientOptions) {
    super(options);
    void keepStreamOpen({
      url: `${this.baseUrl}/stream`,
      sdkKey: options.sdkKey,
      timing: this.timing,
      signal: this.closing.signal,
      // The first snapshot of a new connection is always the truth, even if the revision is lower,
      // which happens when the API's database was restored from a backup.
      onAttempt: () => {
        this.revision = 0;
      },
      onEvent: ({ event, data }) => {
        if (event === 'snapshot') this.applySnapshot(parseSnapshot(data));
      },
      onStatus: (status) => {
        this.setStatus(status);
      },
    });
  }

  /**
   * Decides for a user who is about to see the feature, and records that they did. Afterwards call
   * reportSuccess() or reportError() on the answer, so Rampguard can compare error rates.
   *
   * Makes no network call. Unknown flags, or none loaded yet, give the default.
   */
  evaluate(flagKey: string, user: User, defaultValue = false): ServerDecision {
    const flag = this.flags.get(flagKey);
    const { enabled, reason } = evaluate(flag, user, defaultValue);
    const record = (type: 'exposure' | 'success' | 'error'): void => {
      // Without a user ID or a real flag there is nothing to compare.
      if (flag === undefined || !user.id) return;
      const flagVersion = flag.version;
      this.events.add({ type, flagKey, flagVersion, userId: user.id, enabled, reason });
    };
    record('exposure');
    return Object.assign(new TrackedDecision(enabled, record), { reason });
  }

  /** Only looks. Sends no events, so use it when the user is not actually shown the feature. */
  isEnabled(flagKey: string, user: User, defaultValue = false): boolean {
    return evaluate(this.flags.get(flagKey), user, defaultValue).enabled;
  }

  private applySnapshot(snapshot: FlagSnapshot): void {
    // Two quick changes can arrive in the wrong order. Never go back to the older one.
    if (snapshot.revision < this.revision) return;
    this.revision = snapshot.revision;
    this.flags = new Map(snapshot.flags.map((flag) => [flag.key, flag]));
    this.flagsArrived();
  }
}
