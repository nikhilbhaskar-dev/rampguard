import type { Response } from 'express';
import type pg from 'pg';
import type { SdkKey } from './keys.js';
import { loadSnapshot } from './snapshot.js';

/** Shorter than Nginx's default 60 seconds, so it never closes a quiet connection. */
const HEARTBEAT_MS = 25_000;

/** A client this far behind is not reading. Dropping it stops its backlog filling our memory. */
const MAX_UNSENT_BYTES = 1024 * 1024;

export interface Stream {
  readonly key: SdkKey;
  send(event: string, data: unknown): void;
  close(): void;
}

/**
 * Remembers every open SDK connection and pushes flag changes to them.
 *
 * This lives in the memory of one process. With several API servers, a change made on one would
 * not reach SDKs connected to another. ARCHITECTURE.md section 9 describes the fix.
 */
export class ChangeHub {
  private readonly streams = new Set<Stream & { ping(): void }>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    private readonly pool: pg.Pool,
    heartbeatMs = HEARTBEAT_MS,
  ) {
    this.heartbeat = setInterval(() => {
      for (const stream of this.streams) stream.ping();
    }, heartbeatMs);
    this.heartbeat.unref();
  }

  /** Turns a response into an open Server-Sent Events stream. */
  open(key: SdkKey, res: Response): Stream {
    const write = (text: string): void => {
      if (res.writableEnded) return;
      res.write(text);
      if (res.writableLength > MAX_UNSENT_BYTES) res.destroy();
    };
    const stream = {
      key,
      send: (event: string, data: unknown) => {
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      ping: () => {
        write(': ping\n\n'); // a comment line, which clients ignore
      },
      close: () => {
        res.end();
      },
    };
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no', // tells Nginx to pass each event on immediately
    });
    res.flushHeaders();
    this.streams.add(stream);
    res.on('close', () => this.streams.delete(stream));
    return stream;
  }

  /** Call only after the change is committed. Never fails: the change itself is already saved. */
  async publish(environmentIds: readonly string[]): Promise<void> {
    await Promise.all(environmentIds.map((id) => this.publishOne(id)));
  }

  private async publishOne(environmentId: string): Promise<void> {
    const affected = [...this.streams].filter((s) => s.key.environmentId === environmentId);
    const servers = affected.filter((stream) => stream.key.kind === 'server');
    for (const stream of affected) {
      if (stream.key.kind === 'browser') stream.send('changed', {});
    }
    if (servers.length === 0) return;
    try {
      const snapshot = await loadSnapshot(this.pool, environmentId, { onlyBrowserVisible: false });
      for (const stream of servers) stream.send('snapshot', snapshot);
    } catch (error) {
      // Disconnecting makes the SDKs reconnect and load the latest flags, so none stay outdated.
      console.error('Could not load flags to publish:', error);
      for (const stream of servers) stream.close();
    }
  }

  /** Cuts off a revoked key at once, instead of when it next reconnects. */
  closeKey(keyId: string): void {
    for (const stream of this.streams) if (stream.key.id === keyId) stream.close();
  }

  /** Open streams never finish by themselves, so the server could not shut down without this. */
  closeAll(): void {
    clearInterval(this.heartbeat);
    for (const stream of this.streams) stream.close();
  }
}
