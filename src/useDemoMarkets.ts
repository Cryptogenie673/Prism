import { useEffect, useState } from 'react';
import {
  applyMarketEvidence, ensureMarkets, marketFor, placeDemoTrade,
  type BoundaryPrices, type DemoLedger, type SettlementVenue, type Timeframe,
} from './demoMarkets.ts';
import { demoChannel, demoTransaction } from './demoStore.ts';
import { fetchDemoBoundary, fetchDemoLive } from './demoPriceClient.ts';
import { livePricesFresh, type LivePrices } from './priceFeeds.ts';

function latestLedger(current: DemoLedger | null, next: DemoLedger) {
  return !current || next.revision > current.revision ? next : current;
}

function useVenueLive(enabled: boolean, venue: SettlementVenue, now: number) {
  const [lastLive, setLive] = useState<LivePrices | null>(null);
  const [liveError, setLiveError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const snapshot = await fetchDemoLive(controller.signal, venue);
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
  }, [enabled, venue]);

  const live = enabled && !liveError && lastLive && livePricesFresh(lastLive, now) ? lastLive : null;
  return { live, lastLive, unavailable: !live && (liveError || lastLive !== null) };
}

export function useDemoMarkets(page: 'markets' | 'portfolio' | 'analysis', timeframe: Timeframe, enabled: boolean) {
  const [ledger, setLedger] = useState<DemoLedger | null>(null);
  const [now, setNow] = useState(Date.now);
  const [storageError, setStorageError] = useState('');
  const [feedErrors, setFeedErrors] = useState<Record<string, string>>({});
  const currentVenue = ledger?.markets[marketFor(timeframe, now).id]?.open?.venue ?? 'Binance spot';
  const portfolioVenues = new Set<SettlementVenue>();
  if (page === 'portfolio' && ledger) {
    for (const position of ledger.positions) {
      const market = ledger.markets[position.marketId];
      if (market.open && !market.resolution && now < market.endsAt) portfolioVenues.add(market.open.venue);
    }
  }
  const global = useVenueLive(
    enabled && ((page === 'markets' && currentVenue === 'Binance spot') || portfolioVenues.has('Binance spot')), 'Binance spot', now,
  );
  const us = useVenueLive(
    enabled && ((page === 'markets' && currentVenue === 'Binance.US spot') || portfolioVenues.has('Binance.US spot')), 'Binance.US spot', now,
  );
  const kraken = useVenueLive(
    enabled && ((page === 'markets' && currentVenue === 'Kraken spot') || portfolioVenues.has('Kraken spot')), 'Kraken spot', now,
  );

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
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const channel = typeof BroadcastChannel === 'function' ? demoChannel() : null;
    const cached = new Map<string, BoundaryPrices>();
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
        type Evidence = { snapshot: BoundaryPrices; issue?: never } | { snapshot: null; issue: string };
        const requests = new Map<string, Promise<Evidence>>();
        function boundary(time: number, venue?: SettlementVenue): Promise<Evidence> {
          const key = `${time}:${venue ?? "auto"}`;
          const saved = cached.get(key);
          if (saved) return Promise.resolve({ snapshot: saved });
          const existing = requests.get(key);
          if (existing) return existing;
          const next = fetchDemoBoundary(time, signal, venue).then(snapshot => {
            cached.set(key, snapshot);
            cached.set(`${time}:${snapshot.venue}`, snapshot);
            return { snapshot };
          }).catch(error => ({ snapshot: null, issue: error instanceof Error ? error.message : "Exchange data unavailable." }));
          requests.set(key, next);
          return next;
        }

        const errors: Record<string, string> = {};
        await Promise.all(pending.map(async market => {
          const opening: Evidence = market.open ? { snapshot: market.open } : await boundary(market.startsAt);
          // Once opening evidence exists, only the same venue can supply the close.
          const closing = opening.snapshot && checkedAt >= market.endsAt
            ? await boundary(market.endsAt, opening.snapshot.venue)
            : null;
          if (signal.aborted) return;
          const next = await demoTransaction(stored =>
            applyMarketEvidence(stored, market.id, opening.snapshot, closing?.snapshot ?? null, checkedAt));
          if (!next.markets[market.id].resolution) {
            const issue = opening.issue ?? closing?.issue;
            if (issue) errors[market.id] = issue;
          }
          publish(next);
          if (next.revision > current.revision && !signal.aborted) channel?.postMessage(null);
        }));
        if (!signal.aborted) setFeedErrors(errors);
        for (const [key, snapshot] of cached) {
          if (snapshot.boundary < checkedAt - 2 * 86_400_000) cached.delete(key);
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
  }, [enabled]);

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

  const venues = { 'Binance spot': global, 'Binance.US spot': us, 'Kraken spot': kraken };
  const { live, lastLive, unavailable: liveUnavailable } = venues[currentVenue];
  return { ledger, now, storageError, feedErrors, live, lastLive, liveUnavailable,
    globalLive: global.live, usLive: us.live, krakenLive: kraken.live, buy };
}
