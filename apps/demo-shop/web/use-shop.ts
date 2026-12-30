import { RampguardBrowserClient } from '@rampguard/sdk/browser';
import { useEffect, useState } from 'react';
import { shopperId, type ShopConfig, type ShopState } from '../shared/shop.js';

const POLL_MS = 1000;

/** Asks the shop's server every second who has which checkout. undefined until it first answers. */
export function useShopState(): { state: ShopState | undefined; shopIsDown: boolean } {
  const [state, setState] = useState<ShopState>();
  const [shopIsDown, setShopIsDown] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    let timer: number | undefined;
    const poll = async (): Promise<void> => {
      try {
        const response = await fetch('/shop/state', { signal: stop.signal });
        if (!response.ok) throw new Error('The shop server failed');
        setState((await response.json()) as ShopState);
        setShopIsDown(false);
      } catch {
        if (stop.signal.aborted) return;
        setShopIsDown(true);
      }
      timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      stop.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return { state, shopIsDown };
}

/** Reads one flag straight from the API with the browser SDK, for the given shopper. */
export function useBrowserFlag(flagKey: string, shopper: number): boolean {
  const [client, setClient] = useState<RampguardBrowserClient>();
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let created: RampguardBrowserClient | undefined;
    const stop = new AbortController();
    const connect = async (): Promise<void> => {
      const response = await fetch('/shop/config', { signal: stop.signal });
      const config = (await response.json()) as ShopConfig;
      if (stop.signal.aborted) return;
      created = new RampguardBrowserClient({
        apiUrl: config.apiUrl,
        sdkKey: config.browserKey,
        user: {},
      });
      setClient(created);
    };
    // Without flags the page still works: every feature simply stays off.
    connect().catch(() => undefined);
    return () => {
      stop.abort();
      created?.close();
    };
  }, []);

  useEffect(() => {
    if (!client) return;
    const stopListening = client.onChange(() => {
      setEnabled(client.isEnabled(flagKey));
    });
    client.setUser({ id: shopperId(shopper) });
    return stopListening;
  }, [client, flagKey, shopper]);

  return enabled;
}
