import { describe, expect, it, vi } from 'vitest';
import { EventQueue, type FlagResult } from '../src/events.js';
import { cleanUpLater, fakeApi, timing } from './fake-api.js';

const result = (n: number, type: FlagResult['type'] = 'success'): FlagResult => ({
  type,
  flagKey: 'checkout',
  flagVersion: 1,
  userId: `u${String(n)}`,
  enabled: true,
  reason: 'ROLLOUT',
});

function createQueue(url: string, log = vi.fn<(message: string) => void>()) {
  const closing = new AbortController();
  cleanUpLater(() => {
    closing.abort();
  });
  return new EventQueue({ url: `${url}/events`, sdkKey: 'k', timing, signal: closing.signal, log });
}

const idsOf = (body: any): string[] => body.events.map((event: any) => event.id);

describe('EventQueue', () => {
  it('sends at once when 100 events are waiting, in a single batch', async () => {
    const batches: string[][] = [];
    const api = await fakeApi({
      events: (_req, res, body) => {
        batches.push(idsOf(body));
        res.end('{}');
      },
    });
    const queue = createQueue(api.url);
    for (let i = 0; i < 99; i++) queue.add(result(i));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(batches).toHaveLength(0);
    queue.add(result(99));
    await vi.waitFor(() => {
      expect(batches.map((batch) => batch.length)).toEqual([100]);
    });
  });

  it('sends a small batch after two seconds', async () => {
    const api = await fakeApi({});
    createQueue(api.url).add(result(1));
    await vi.waitFor(
      () => {
        expect(api.counts.events).toBe(1);
      },
      { timeout: 3000 },
    );
  });

  it('repeats the same IDs in every retry, and loses nothing added meanwhile', async () => {
    const attempts: string[][] = [];
    const api = await fakeApi({
      events: (_req, res, body, count) => {
        attempts.push(idsOf(body));
        if (count === 1) {
          queue.add(result(2)); // arrives while the first batch still needs retries
          res.writeHead(500).end();
        } else if (count === 2) res.writeHead(429).end();
        else if (count === 3) res.destroy(); // stored or not? The SDK cannot know.
        else res.end('{}');
      },
    });
    const queue = createQueue(api.url);
    queue.add(result(1));
    await queue.flush();

    const [first, second, third, fourth, ...later] = attempts;
    expect(first).toHaveLength(1);
    expect([second, third, fourth]).toEqual([first, first, first]);
    expect(later.flat()).toHaveLength(1);
    expect(later.flat()).not.toEqual(first);
    expect(first?.[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('records an exposure once, but every result', async () => {
    const types: string[] = [];
    const api = await fakeApi({
      events: (_req, res, body) => {
        types.push(...body.events.map((event: any) => event.type));
        res.end('{}');
      },
    });
    const queue = createQueue(api.url);
    for (let i = 0; i < 3; i++) {
      queue.add(result(1, 'exposure'));
      queue.add(result(1, 'error'));
    }
    queue.add({ ...result(1, 'exposure'), flagVersion: 2 });
    await queue.flush();
    expect(types.sort()).toEqual(['error', 'error', 'error', 'exposure', 'exposure']);
  });

  it('drops the oldest events when the API is down for long', async () => {
    const log = vi.fn<(message: string) => void>();
    const queue = createQueue('http://127.0.0.1:1', log);
    for (let i = 0; i < 12_000; i++) queue.add(result(i));
    expect(log).toHaveBeenCalledOnce();
    const started = Date.now();
    await queue.flush(50); // must not hang a server that is shutting down
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('gives up on a refused batch, and stops completely when the key is revoked', async () => {
    const api = await fakeApi({
      events: (_req, res, _body, count) => res.writeHead(count === 1 ? 400 : 401).end(),
    });
    const queue = createQueue(api.url);
    for (let i = 0; i < 4; i++) {
      queue.add(result(i));
      await queue.flush();
    }
    expect(api.counts.events).toBe(2);
  });
});
