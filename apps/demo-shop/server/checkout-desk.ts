import { SHOPPER_COUNT, shopperId } from '../shared/shop.js';
import type { Flags } from './app.js';

const ORDERS_PER_SECOND = 25;
const TICK_MS = 200;
/** Stops by itself, so a forgotten demo does not keep a paid database busy all night. */
const MAX_TRAFFIC_MS = 10 * 60_000;

/** Even a healthy checkout fails sometimes, as real ones do: a declined payment, a lost signal. */
const NORMAL_FAILURE_RATE = 0.02;
const BROKEN_FAILURE_RATE = 0.6;

/** Takes orders from real visitors and simulated shoppers, and tells Rampguard how each one went. */
export class CheckoutDesk {
  /** The demo's bug. It affects only the new checkout. */
  isBroken = false;
  readonly failing = new Set<number>();

  private timer: NodeJS.Timeout | undefined;
  private stopAt = 0;
  private nextShopper = 0;

  constructor(
    private readonly flags: Pick<Flags, 'evaluate'>,
    private readonly random: () => number = Math.random,
  ) {}

  get isTrafficOn(): boolean {
    return this.timer !== undefined;
  }

  /** A visitor's own order. While the new checkout is broken it always fails, so they see it. */
  placeOrder(shopper: number): { worked: boolean; isNew: boolean } {
    return this.checkOut(shopper, { normal: 0, broken: 1 });
  }

  startTraffic(): void {
    this.stopAt = Date.now() + MAX_TRAFFIC_MS;
    this.timer ??= setInterval(() => {
      if (Date.now() >= this.stopAt) this.stopTraffic();
      else for (let i = 0; i < (ORDERS_PER_SECOND * TICK_MS) / 1000; i++) this.simulateOrder();
    }, TICK_MS);
  }

  stopTraffic(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.failing.clear();
  }

  /** 37 shares no factor with 1,000, so this visits every shopper once before repeating. */
  simulateOrder(): void {
    this.nextShopper = (this.nextShopper + 37) % SHOPPER_COUNT;
    this.checkOut(this.nextShopper + 1, {
      normal: NORMAL_FAILURE_RATE,
      broken: BROKEN_FAILURE_RATE,
    });
  }

  private checkOut(
    shopper: number,
    failureRates: { normal: number; broken: number },
  ): { worked: boolean; isNew: boolean } {
    const decision = this.flags.evaluate('new-checkout', { id: shopperId(shopper) });
    const isNew = decision.enabled;
    const failureRate = isNew && this.isBroken ? failureRates.broken : failureRates.normal;
    const worked = this.random() >= failureRate;
    if (worked) {
      decision.reportSuccess();
      this.failing.delete(shopper);
    } else {
      decision.reportError();
      this.failing.add(shopper);
    }
    return { worked, isNew };
  }
}
