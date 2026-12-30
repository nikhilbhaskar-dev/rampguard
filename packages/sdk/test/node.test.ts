import { describe, expect, it, vi } from 'vitest';
import { RampguardClient } from '../src/node.js';
import { cleanUpLater, fakeApi, sendEvent, timing } from './fake-api.js';

const user = { id: 'u1' };
const snapshot = (revision: number, enabled: boolean) => ({
  revision,
  flags: [{ key: 'checkout', salt: 's', enabled, rolloutBps: 10_000, rules: [], version: 1 }],
});

function connect(url: string, log = vi.fn<(message: string) => void>()): RampguardClient {
  const client = new RampguardClient({ apiUrl: `${url}/`, sdkKey: 'rg_srv_test', log, timing });
  cleanUpLater(() => {
    client.close();
  });
  return client;
}

describe('RampguardClient', () => {
  it('sends its key in a header, then decides from memory', async () => {
    const api = await fakeApi({
      stream: (req, res) => {
        const isRight = req.headers.authorization === 'Bearer rg_srv_test' && !req.url?.includes('rg_');
        sendEvent(res, 'snapshot', snapshot(1, isRight));
      },
    });
    const client = connect(api.url);
    expect(await client.ready()).toBe(true);
    for (let i = 0; i < 1000; i++) client.isEnabled('checkout', { id: String(i) });
    expect(client.evaluate('checkout', user)).toMatchObject({ enabled: true, reason: 'ROLLOUT' });
    expect(client.status).toBe('live');
    expect(api.counts).toEqual({ stream: 1, evaluate: 0, events: 0 });
  });

  it('uses defaults and does not throw when the API was never reachable', async () => {
    const client = connect('http://127.0.0.1:1');
    expect(await client.ready(50)).toBe(false);
    expect(client.isEnabled('checkout', user)).toBe(false);
    expect(client.isEnabled('checkout', user, true)).toBe(true);
    expect(client.status).toBe('reconnecting');
  });

  it('keeps the last flags during an outage and catches up afterwards', async () => {
    let isDown = false;
    const api = await fakeApi({
      stream: (_req, res, _body, count) => {
        if (isDown) {
          res.writeHead(503).end();
          return;
        }
        sendEvent(res, 'snapshot', snapshot(count, count === 1));
        if (count === 1) {
          setTimeout(() => {
            isDown = true;
            res.destroy();
          }, 20);
        }
      },
    });
    const client = connect(api.url);
    await client.ready();
    await vi.waitFor(() => {
      expect(api.counts.stream).toBeGreaterThan(3); // several failed attempts
    });
    expect(client.status).toBe('reconnecting');
    expect(client.isEnabled('checkout', user)).toBe(true);

    isDown = false;
    await vi.waitFor(() => {
      expect(client.status).toBe('live');
    });
    expect(client.isEnabled('checkout', user)).toBe(false);
  });

  it('ignores an older snapshot that arrives late', async () => {
    const api = await fakeApi({
      stream: (_req, res) => {
        sendEvent(res, 'snapshot', snapshot(5, true));
        sendEvent(res, 'snapshot', snapshot(4, false));
        sendEvent(res, 'done', {});
      },
    });
    const client = connect(api.url);
    await client.ready();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(client.isEnabled('checkout', user)).toBe(true);
  });

  it('accepts a lower revision on a new connection, as after a database restore', async () => {
    const api = await fakeApi({
      stream: (_req, res, _body, count) => {
        sendEvent(res, 'snapshot', count === 1 ? snapshot(50, true) : snapshot(3, false));
        if (count === 1) setTimeout(() => res.destroy(), 20);
      },
    });
    const client = connect(api.url);
    await client.ready();
    await vi.waitFor(() => {
      expect(client.isEnabled('checkout', user)).toBe(false);
    });
  });

  it('reconnects when the connection goes silent, but not while heartbeats arrive', async () => {
    const api = await fakeApi({
      stream: (_req, res, _body, count) => {
        sendEvent(res, 'snapshot', snapshot(count, true));
        if (count === 2) {
          const pings = setInterval(() => res.write(': ping\n\n'), 40);
          res.on('close', () => {
            clearInterval(pings);
          });
        }
      },
    });
    connect(api.url);
    await vi.waitFor(() => {
      expect(api.counts.stream).toBe(2); // the first stream stayed open but silent
    });
    await new Promise((resolve) => setTimeout(resolve, timing.silenceMs * 3));
    expect(api.counts.stream).toBe(2);
  });

  it.each(['not json', '{"flags":[]}', 'null'])('survives the bad snapshot %j', async (bad) => {
    const api = await fakeApi({
      stream: (_req, res, _body, count) => {
        sendEvent(res, 'snapshot', count === 1 ? bad : snapshot(1, true));
      },
    });
    const client = connect(api.url);
    expect(await client.ready()).toBe(true);
    expect(client.isEnabled('checkout', user)).toBe(true);
  });

  it('stops trying and says so when its key is refused', async () => {
    const api = await fakeApi({ stream: (_req, res) => res.writeHead(401).end() });
    const log = vi.fn<(message: string) => void>();
    const client = connect(api.url, log);
    await vi.waitFor(() => {
      expect(client.status).toBe('unauthorized');
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(api.counts.stream).toBe(1);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).not.toContain('rg_srv_test');
  });

  it('stops everything on close', async () => {
    const api = await fakeApi({ stream: (_req, res) => res.writeHead(500).end() });
    const client = connect(api.url);
    await vi.waitFor(() => {
      expect(api.counts.stream).toBeGreaterThan(1);
    });
    client.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const attempts = api.counts.stream;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(api.counts.stream).toBe(attempts);
    expect(client.status).toBe('closed');
  });

  it('is not broken by a listener that throws', async () => {
    const api = await fakeApi({
      stream: (_req, res) => {
        sendEvent(res, 'snapshot', snapshot(1, true));
      },
    });
    const client = connect(api.url);
    const working = vi.fn();
    client.onChange(() => {
      throw new Error('bug in the app');
    });
    client.onChange(working);
    await client.ready();
    await vi.waitFor(() => {
      expect(client.status).toBe('live');
    });
    expect(working).toHaveBeenCalled();
    expect(api.counts.stream).toBe(1);
  });
});
