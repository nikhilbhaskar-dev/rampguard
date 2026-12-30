import { defaultTiming, type Timing } from './backoff.js';
import { EventQueue } from './events.js';
import type { ConnectionStatus } from './stream.js';

export interface ClientOptions {
  /** Address of the Rampguard API, such as https://flags.example.com */
  apiUrl: string;
  sdkKey: string;
  /** Receives problems worth knowing about. Defaults to console.warn. */
  log?: (message: string) => void;
  /** Mainly for tests. */
  timing?: Partial<Timing>;
}

/** What both clients share: status, change listeners, waiting for the first flags, and closing. */
export abstract class ClientBase {
  protected readonly baseUrl: string;
  protected readonly timing: Timing;
  protected readonly log: (message: string) => void;
  protected readonly closing = new AbortController();
  protected readonly events: EventQueue;

  private readonly listeners = new Set<() => void>();
  private currentStatus: ConnectionStatus = 'connecting';
  private markLoaded!: () => void;
  private readonly loaded = new Promise<void>((resolve) => {
    this.markLoaded = resolve;
  });

  protected constructor(protected readonly options: ClientOptions) {
    this.baseUrl = `${options.apiUrl.replace(/\/+$/, '')}/sdk/v1`;
    this.timing = { ...defaultTiming, ...options.timing };
    this.log =
      options.log ??
      ((message) => {
        console.warn(message);
      });
    this.events = new EventQueue({
      url: `${this.baseUrl}/events`,
      sdkKey: options.sdkKey,
      timing: this.timing,
      signal: this.closing.signal,
      log: this.log,
    });
  }

  get status(): ConnectionStatus {
    return this.currentStatus;
  }

  /**
   * Waits for the first flags. Resolves to false if they do not arrive in time, and never
   * rejects, so a Rampguard outage cannot stop your app from starting.
   */
  async ready(timeoutMs = 5_000): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, timeoutMs);
    });
    const result = await Promise.race([this.loaded.then(() => true), timeout]);
    clearTimeout(timer);
    return result;
  }

  /** Runs the listener after flags or the connection status change. Returns "stop listening". */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Sends waiting events now. Await this before close() so the last ones are not lost. */
  flush(timeoutMs?: number): Promise<void> {
    return this.events.flush(timeoutMs);
  }

  /** Disconnects. Flags keep their last known values, and unsent events are dropped. */
  close(): void {
    this.closing.abort();
    this.setStatus('closed');
  }

  protected flagsReset(): void {
    this.notify();
  }

  protected flagsArrived(): void {
    this.markLoaded();
    this.notify();
  }

  protected setStatus(status: ConnectionStatus): void {
    if (status === this.currentStatus || this.currentStatus === 'closed') return;
    this.currentStatus = status;
    if (status === 'unauthorized') {
      this.log('Rampguard: the SDK key was refused. Flags will no longer update.');
    }
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        // A bug in the app's listener must not break the flag connection.
        this.log(`Rampguard: a change listener failed: ${String(error)}`);
      }
    }
  }
}
