import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createShop, type Flags } from '../server/app.js';
import { CheckoutDesk } from '../server/checkout-desk.js';

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** Stand-in for the SDK. Remembers what the shop reported. */
function fakeFlags(enabled: Record<string, string[]>) {
  const reports: { user: string; enabled: boolean; result: string }[] = [];
  const isEnabled = (key: string, user: { id: string }) => enabled[key]?.includes(user.id) ?? false;
  const flags: Flags = {
    status: 'live',
    isEnabled,
    evaluate: (key, user) => {
      const isOn = isEnabled(key, user);
      const report = (result: string) => () => {
        reports.push({ user: user.id, enabled: isOn, result });
      };
      return { enabled: isOn, reportSuccess: report('success'), reportError: report('error') };
    },
  };
  return { flags, reports };
}

async function start(enabled: Record<string, string[]>) {
  const { flags, reports } = fakeFlags(enabled);
  const desk = new CheckoutDesk(flags);
  const config = { apiUrl: 'http://api.test', browserKey: 'rg_web_public' };
  const server = createShop(flags, desk, config).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  stops.push(() => {
    desk.stopTraffic();
    server.close();
  });
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const post = async (path: string, body: unknown) => {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : undefined };
  };
  return {
    reports,
    get: async (path: string): Promise<any> => (await fetch(url + path)).json(),
    order: (body: unknown) => post('/shop/orders', body),
    control: (body: unknown) => post('/shop/controls', body),
  };
}

describe('demo shop server', () => {
  it('reports which of the 1,000 shoppers have the new checkout, without recording a visit', async () => {
    const shop = await start({ 'new-checkout': ['shopper-1', 'shopper-1000'] });
    const state = await shop.get('/shop/state');
    expect(state).toMatchObject({ status: 'live', isTrafficOn: false, isCheckoutBroken: false });
    expect(state.crowd).toBe(`1${'0'.repeat(998)}1`);
    expect(shop.reports).toEqual([]);
  });

  it('chooses the checkout and delivery fee on the server', async () => {
    const shop = await start({ 'new-checkout': ['shopper-5'], 'free-delivery': ['shopper-6'] });
    const order = async (shopper: number) =>
      (await shop.order({ shopper, productId: 'teen' })).body;
    expect(await order(5)).toMatchObject({ checkout: 'new', total: 809 });
    expect(await order(6)).toMatchObject({ checkout: 'old', total: 749 });
  });

  it('breaks only the new checkout, and reports the failure', async () => {
    const shop = await start({ 'new-checkout': ['shopper-5'] });
    await shop.control({ isCheckoutBroken: true });
    expect((await shop.order({ shopper: 5, productId: 'ek' })).status).toBe(500);
    expect((await shop.order({ shopper: 6, productId: 'ek' })).status).toBe(201);
    expect((await shop.get('/shop/state')).failing).toEqual([5]);

    await shop.control({ isCheckoutBroken: false });
    expect((await shop.order({ shopper: 5, productId: 'ek' })).status).toBe(201);
    expect((await shop.get('/shop/state')).failing).toEqual([]);
    expect(shop.reports).toEqual([
      { user: 'shopper-5', enabled: true, result: 'error' },
      { user: 'shopper-6', enabled: false, result: 'success' },
      { user: 'shopper-5', enabled: true, result: 'success' },
    ]);
  });

  it('starts and stops simulated shoppers', async () => {
    const shop = await start({});
    await shop.control({ isTrafficOn: true });
    await expect.poll(() => shop.reports.length).toBeGreaterThan(5);
    expect((await shop.get('/shop/state')).isTrafficOn).toBe(true);
    await shop.control({ isTrafficOn: false });
    expect((await shop.get('/shop/state')).isTrafficOn).toBe(false);
    expect((await shop.control({ isTrafficOn: 'yes' })).status).toBe(400);
  });

  it('sends every shopper through once before repeating, with realistic failure rates', () => {
    const half = Array.from({ length: 500 }, (_, n) => `shopper-${String(n + 1)}`);
    const { flags, reports } = fakeFlags({ 'new-checkout': half });
    let turn = 0;
    const desk = new CheckoutDesk(flags, () => (turn++ % 100) / 100); // evenly spread, not random
    desk.isBroken = true;
    for (let i = 0; i < 1000; i++) desk.simulateOrder();
    expect(new Set(reports.map((report) => report.user)).size).toBe(1000);
    const errorRate = (enabled: boolean) => {
      const group = reports.filter((report) => report.enabled === enabled);
      return group.filter((report) => report.result === 'error').length / group.length;
    };
    expect(errorRate(true)).toBeGreaterThan(0.5);
    expect(errorRate(false)).toBeLessThan(0.05);
  });

  it.each([
    { shopper: 0, productId: 'teen' },
    { shopper: 1001, productId: 'teen' },
    { shopper: 1, productId: 'paanch' },
    { shopper: 1, productId: 'teen', total: 1 },
    {},
  ])('refuses the order %j', async (body) => {
    expect((await (await start({})).order(body)).status).toBe(400);
  });

  it('gives the page only the public browser key', async () => {
    const config = await (await start({})).get('/shop/config');
    expect(config).toEqual({ apiUrl: 'http://api.test', browserKey: 'rg_web_public' });
  });
});
