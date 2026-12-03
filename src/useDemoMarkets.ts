import { useEffect, useState } from 'react';
import { ASSETS } from './assets.ts';
import { applyMarketEvidence, ensureMarkets, placeDemoTrade, type BoundaryPrices, type DemoLedger } from './demoMarkets.ts';
import { demoChannel, demoTransaction } from './demoStore.ts';
import { fetchBoundaryPrices, fetchLivePrices, livePricesFresh, type LivePrices } from './priceFeeds.ts';

function latestLedger(current: DemoLedger | null, next: DemoLedger) {
  return !current || next.revision > current.revision ? next : current;
}

export function useDemoMarkets(showLivePrices: boolean) {
  const [ledger, setLedger] = useState<DemoLedger | null>(null);
  const [now, setNow] = useState(Date.now);
  const [storageError, setStorageError] = useState('');
  const [lastLive, setLive] = useState<LivePrices | null>(null);
  const [liveError, setLiveError] = useState(false);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 1_000);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const channel = typeof BroadcastChannel === 'function' ? demoChannel() : null;
    const cached = new Map<number, BoundaryPrices>();
    let timer: ReturnType<typeof setTimeout>;

    const publish = (next: DemoLedger) => {
      if (!signal.aborted) {
        setLedger(current => latestLedger(current, next));
        setStorageError('');
      }
    };
    if (channel) channel.onmessage = () => {
      void demoTransaction().then(publish).catch(() => {
        if (!signal.aborted) setStorageError('Could not read your saved demo markets.');
      });
    };

    async function poll() {
      try {
        const checkedAt = Date.now();
        const current = await demoTransaction(stored => ensureMarkets(stored, checkedAt));
        publish(current);
        if (signal.aborted) return;

        const pending = Object.values(current.markets).filter(market =>
          !market.resolution && (!market.open || checkedAt >= market.endsAt));
        const requests = new Map<number, Promise<BoundaryPrices | null>>();
        function boundary(time: number) {
          const saved = cached.get(time);
          if (saved) return Promise.resolve(saved);
          const existing = requests.get(time);
          if (existing) return existing;
          const next = fetchBoundaryPrices(time, signal).then(snapshot => {
            cached.set(time, snapshot);
            return snapshot;
          }).catch(() => null);
          requests.set(time, next);
          return next;
        }

        await Promise.all(pending.map(async market => {
          const [opening, closing] = await Promise.all([
            market.open ?? boundary(market.startsAt),
            checkedAt >= market.endsAt ? boundary(market.endsAt) : null,
          ]);
          if (signal.aborted) return;
          const next = await demoTransaction(stored =>
            applyMarketEvidence(stored, market.id, opening, closing, checkedAt));
          publish(next);
          if (next.revision > current.revision && !signal.aborted) channel?.postMessage(null);
        }));
        for (const time of cached.keys()) {
          if (time < checkedAt - 2 * 86_400_000) cached.delete(time);
        }
      } catch {
        if (!signal.aborted) setStorageError('Could not save the demo ledger. Predictions are paused.');
      } finally {
        if (!signal.aborted) timer = setTimeout(poll, 5_000);
      }
    }

    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      channel?.close();
    };
  }, []);

  useEffect(() => {
    if (!showLivePrices) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const snapshot = await fetchLivePrices(ASSETS, controller.signal);
        if (!controller.signal.aborted) {
          setLive(snapshot);
          setLiveError(false);
        }
      } catch {
        if (!controller.signal.aborted) setLiveError(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 10_000);
      }
    }
    void poll();

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [showLivePrices]);

  async function buy(id: string, tradeCount: number, budget: bigint, weights: number[], prediction: string) {
    const next = await demoTransaction(current => placeDemoTrade(
      current, id, tradeCount, budget, weights, prediction, Date.now()
    ));
    setLedger(current => latestLedger(current, next));
    if (typeof BroadcastChannel === 'function') {
      const channel = demoChannel();
      channel.postMessage(null);
      channel.close();
    }
  }

  const live = !liveError && lastLive && livePricesFresh(lastLive, now) ? lastLive : null;
  return { ledger, now, storageError, live, liveUnavailable: !live && (liveError || lastLive !== null), buy };
}
