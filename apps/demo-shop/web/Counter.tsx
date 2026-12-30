import type { SdkStatus, ShopState } from '../shared/shop.js';
import { SHOPPER_COUNT } from '../shared/shop.js';
import { useState } from 'react';
import { Crowd } from './Crowd.js';

interface Props {
  state: ShopState | undefined;
  shopIsDown: boolean;
  shopper: number;
  onShopper: (shopper: number) => void;
}

const statusText: Record<SdkStatus, string> = {
  connecting: 'Connecting to Rampguard. Every feature is off until the first flags arrive.',
  live: 'Connected to Rampguard. Flag changes appear here within a second.',
  reconnecting: 'Rampguard is unreachable. The shop keeps using the last flags it received.',
  unauthorized: 'Rampguard refused the SDK key. Run pnpm seed:demo, then restart the shop.',
  closed: 'Disconnected from Rampguard.',
};

const nobody: readonly number[] = [];

/** The demo's two switches: simulated shoppers, and a bug in the new checkout. */
function Controls({ state }: { state: ShopState }) {
  const [failed, setFailed] = useState(false);
  const send = async (change: object): Promise<void> => {
    try {
      const response = await fetch('/shop/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      });
      setFailed(!response.ok);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="mt-6 flex flex-wrap gap-3">
      <button
        type="button"
        className="bg-marigold text-ink min-h-12 cursor-pointer rounded-lg px-5 font-semibold hover:brightness-95"
        onClick={() => void send({ isTrafficOn: !state.isTrafficOn })}
      >
        {state.isTrafficOn ? 'Stop shoppers' : 'Send in shoppers'}
      </button>
      <button
        type="button"
        className="bg-rani min-h-12 cursor-pointer rounded-lg px-5 font-semibold text-white hover:brightness-90"
        onClick={() => void send({ isCheckoutBroken: !state.isCheckoutBroken })}
      >
        {state.isCheckoutBroken ? 'Fix checkout' : 'Break checkout'}
      </button>
      <p className="basis-full">
        {state.isTrafficOn ? '25 simulated orders a second. ' : 'No simulated orders. '}
        {state.isCheckoutBroken
          ? 'The new checkout is broken, so most of its orders fail.'
          : 'The new checkout works.'}
      </p>
      {failed && <p role="alert">That did not work. Check that the shop server is running.</p>}
    </div>
  );
}

const linkStyle =
  'min-h-11 cursor-pointer text-left underline decoration-2 underline-offset-4 hover:text-marigold disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60';

export function Counter({ state, shopIsDown, shopper, onShopper }: Props) {
  const crowd = state?.crowd ?? '0'.repeat(SHOPPER_COUNT);
  const lit = crowd.split('1').length - 1;
  const isHealthy = !shopIsDown && state?.status === 'live';

  /** The next shopper after this one with the given checkout, starting over at the end. */
  const findNext = (value: '0' | '1'): number => {
    const later = crowd.indexOf(value, shopper);
    return (later === -1 ? crowd.indexOf(value) : later) + 1;
  };

  return (
    <aside className="bg-ink p-6 text-white sm:p-10 lg:min-h-screen">
      <h2 className="text-3xl font-bold">Behind the counter</h2>
      <p className="mt-1 max-w-prose">
        <strong className="text-marigold tabular-nums">{lit.toLocaleString('en-IN')}</strong> of 1,000
        shoppers get the new checkout. Pink means their
        last order failed. Pick a dot to shop as that person.
      </p>

      <div className="my-6">
        <Crowd crowd={crowd} failing={state?.failing ?? nobody} selected={shopper} onSelect={onShopper} />
      </div>

      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <label className="block">
          <span className="block text-base">You are shopper</span>
          <input
            type="number"
            min={1}
            max={SHOPPER_COUNT}
            value={shopper}
            onChange={(event) => {
              const next = event.target.valueAsNumber;
              if (Number.isInteger(next) && next >= 1 && next <= SHOPPER_COUNT) onShopper(next);
            }}
            className="text-ink focus-visible:outline-marigold mt-1 h-12 w-28 rounded-lg bg-white px-3 text-xl font-semibold tabular-nums"
          />
        </label>
        <div className="flex flex-col">
        <button
          type="button"
          className={linkStyle}
          disabled={lit === 0}
          onClick={() => {
            onShopper(findNext('1'));
          }}
        >
          Find one with the new checkout
        </button>
        <button
          type="button"
          className={linkStyle}
          disabled={lit === SHOPPER_COUNT}
          onClick={() => {
            onShopper(findNext('0'));
          }}
        >
          Find one with the old checkout
        </button>
        </div>
      </div>

      {state && !shopIsDown && <Controls state={state} />}

      <p role="status" className="mt-8 flex max-w-prose gap-3">
        <span
          aria-hidden="true"
          className={`mt-2 size-3 shrink-0 rounded-full ${isHealthy ? 'bg-marigold' : 'bg-rani'}`}
        />
        {shopIsDown
          ? 'The shop server is not answering. Start it with pnpm dev:shop.'
          : statusText[state?.status ?? 'connecting']}
      </p>
    </aside>
  );
}
