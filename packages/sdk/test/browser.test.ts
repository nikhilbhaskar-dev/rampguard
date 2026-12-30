import { describe, expect, it, vi } from 'vitest';
import { RampguardBrowserClient } from '../src/browser.js';
import { cleanUpLater, fakeApi, sendEvent, timing } from './fake-api.js';

function connect(url: string, log = vi.fn<(message: string) => void>()) {
  const client = new RampguardBrowserClient({
    apiUrl: url,
    sdkKey: 'rg_web_test',
    user: { id: 'asha' },
    log,
    timing,
  });
  cleanUpLater(() => {
    client.close();
  });
  return client;
}

const answer = (enabled: boolean): string =>
  JSON.stringify({ revision: 1, flags: { banner: { enabled, version: 1 } } });

const announce = { stream: (_req: unknown, res: any) => { sendEvent(res, 'changed', {}); } };

describe('RampguardBrowserClient', () => {
  it('asks the API for answers, and again after each change', async () => {
    let enabled = true;
    let push = (): void => undefined;
    const api = await fakeApi({
      stream: (_req, res) => {
        push = () => {
          sendEvent(res, 'changed', {});
        };
        push();
      },
      evaluate: (_req, res, body) => res.end(answer(enabled && body.user.id === 'asha')),
    });
    const client = connect(api.url);
    expect(client.isEnabled('banner', true)).toBe(true); // nothing loaded: the default
    await client.ready();
    expect(client.isEnabled('banner')).toBe(true);
    expect(client.isEnabled('constructor')).toBe(false);

    enabled = false;
    push();
    await vi.waitFor(() => {
      expect(client.isEnabled('banner', true)).toBe(false);
    });
  });

  it('forgets the old answers as soon as the user changes', async () => {
    const api = await fakeApi({
      ...announce,
      evaluate: (_req, res, body) => {
        if (body.user.id === 'asha') res.end(answer(true)); // Ravi's answer never arrives
      },
    });
    const client = connect(api.url);
    await client.ready();
    expect(client.isEnabled('banner')).toBe(true);
    client.setUser({ id: 'ravi' });
    expect(client.isEnabled('banner')).toBe(false);
  });

  it('drops a slow answer meant for the previous user', async () => {
    const api = await fakeApi({
      ...announce,
      // Asha's answer is slow, so it arrives after Ravi has taken over.
      evaluate: (_req, res, body) => {
        const isAsha = body.user.id === 'asha';
        setTimeout(() => res.end(answer(isAsha)), isAsha ? 60 : 5);
      },
    });
    const client = connect(api.url);
    await vi.waitFor(() => {
      expect(api.counts.evaluate).toBe(1);
    });
    client.setUser({ id: 'ravi' });
    // Watch every change: a later refresh could hide a moment when Asha's answer was shown.
    const seen: boolean[] = [];
    client.onChange(() => seen.push(client.isEnabled('banner')));
    await client.ready();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(seen).toContain(false);
    expect(seen).not.toContain(true);
  });

  it('retries server errors but not a request that is simply wrong', async () => {
    const flaky = await fakeApi({
      ...announce,
      evaluate: (_req, res, _body, count) => {
        if (count < 3) res.writeHead(count === 1 ? 500 : 429).end();
        else res.end(answer(true));
      },
    });
    const client = connect(flaky.url);
    expect(await client.ready()).toBe(true);
    expect(client.isEnabled('banner')).toBe(true);

    const refusing = await fakeApi({ ...announce, evaluate: (_req, res) => res.writeHead(400).end() });
    const log = vi.fn<(message: string) => void>();
    connect(refusing.url, log);
    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledOnce();
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(refusing.counts.evaluate).toBe(1);
  });
});
