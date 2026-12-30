import { randomInt } from 'node:crypto';
import express, { type Express } from 'express';
import { z } from 'zod';
import {
  DELIVERY_FEE,
  products,
  SHOPPER_COUNT,
  shopperId,
  type Order,
  type SdkStatus,
  type ShopConfig,
  type ShopState,
} from '../shared/shop.js';
import type { CheckoutDesk } from './checkout-desk.js';

/** The part of the Rampguard client the shop needs. Tests pass a simple stand-in. */
export interface Flags {
  readonly status: SdkStatus;
  isEnabled(flagKey: string, user: { id: string }): boolean;
  evaluate(flagKey: string, user: { id: string }): {
    enabled: boolean;
    reportSuccess(): void;
    reportError(): void;
  };
}

const orderSchema = z.strictObject({
  shopper: z.number().int().min(1).max(SHOPPER_COUNT),
  productId: z.string(),
});

const controlsSchema = z.strictObject({
  isTrafficOn: z.boolean().optional(),
  isCheckoutBroken: z.boolean().optional(),
});

export function createShop(
  flags: Flags,
  checkout: CheckoutDesk,
  config: ShopConfig,
  webRoot?: string,
): Express {
  const app = express();
  const readJson = express.json({ limit: '10kb' });
  app.disable('x-powered-by');

  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // The browser key is meant to be public. The server key never appears here.
  app.get('/shop/config', (_req, res) => {
    res.json(config);
  });

  // 1,000 decisions per call, all made in this process's memory.
  app.get('/shop/state', (_req, res) => {
    const crowd = Array.from({ length: SHOPPER_COUNT }, (_, index) =>
      flags.isEnabled('new-checkout', { id: shopperId(index + 1) }) ? '1' : '0',
    ).join('');
    res.set('Cache-Control', 'no-store');
    res.json({
      status: flags.status,
      crowd,
      failing: [...checkout.failing],
      isTrafficOn: checkout.isTrafficOn,
      isCheckoutBroken: checkout.isBroken,
    } satisfies ShopState);
  });

  /** The demo's controls: start or stop simulated shoppers, and break or fix the new checkout. */
  app.post('/shop/controls', readJson, (req, res) => {
    const body = controlsSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Send isTrafficOn or isCheckoutBroken.' });
      return;
    }
    const { isTrafficOn, isCheckoutBroken } = body.data;
    if (isCheckoutBroken !== undefined) checkout.isBroken = isCheckoutBroken;
    if (isTrafficOn === true) checkout.startTraffic();
    if (isTrafficOn === false) checkout.stopTraffic();
    res.status(204).end();
  });

  app.post('/shop/orders', readJson, (req, res) => {
    const body = orderSchema.safeParse(req.body);
    const product = products.find((candidate) => candidate.id === body.data?.productId);
    if (!body.success || product === undefined) {
      res.status(400).json({ error: 'Choose a tiffin and a shopper from 1 to 1000.' });
      return;
    }
    // Decided here, not by the page: a price or checkout sent by a browser can be faked.
    const user = { id: shopperId(body.data.shopper) };
    const fee = flags.isEnabled('free-delivery', user) ? 0 : DELIVERY_FEE;
    const attempt = checkout.placeOrder(body.data.shopper);
    if (!attempt.worked) {
      res.status(500).json({ error: 'The checkout crashed before the order was placed.' });
      return;
    }
    const order: Order = {
      number: `D${String(randomInt(1000, 10_000))}`,
      checkout: attempt.isNew ? 'new' : 'old',
      total: product.price + fee,
    };
    res.status(201).json(order);
  });

  if (webRoot !== undefined) app.use(express.static(webRoot));
  return app;
}
