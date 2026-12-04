import { ASSETS, type Asset } from './assets.ts';
import type { DemoMarket } from './demoMarkets.ts';
import type { LivePrices } from './priceFeeds.ts';

// What the Analysis page should assume. A real market has a locked opening snapshot and a fixed end time, so the
// calculator must use those, exactly like the trade-ticket risk panel does. Otherwise it is a labelled sandbox.
export interface AnalysisBasis {
  startPrices: Record<Asset, number>;
  endTs: number; // unix seconds
  q: number[];
  locked: boolean;
  label: string;
}
export type AnalysisBasisResult = { ok: true; basis: AnalysisBasis } | { ok: false; reason: string };
export interface Sandbox { startPrices: Record<Asset, number> | undefined; endTs: number; q: number[] }

export function analysisBasis(
  market: DemoMarket | null | undefined, live: LivePrices | null | undefined, sandbox: Sandbox, nowMs: number = Date.now(),
): AnalysisBasisResult {
  if (!live) return { ok: false, reason: 'Waiting for live prices.' };
  if (ASSETS.some(asset => !Number.isFinite(live.prices[asset]) || live.prices[asset] <= 0)) {
    return { ok: false, reason: 'The live prices are invalid, so no estimate is shown.' };
  }
  const open = market?.open;
  if (market && open) {
    if (market.resolution) return { ok: false, reason: 'This market is already resolved, so there is nothing left to estimate.' };
    if (nowMs >= market.endsAt) return { ok: false, reason: 'This market has ended and is waiting for its final price.' };
    if (open.quote !== live.quote || open.venue !== `${live.source} spot`) {
      return {
        ok: false,
        reason: `The live prices come from ${live.source} (${live.quote}), but this market settles on ${open.venue} (${open.quote}). ` +
          'Estimates are hidden rather than guessed.',
      };
    }
    if (ASSETS.some(asset => !Number.isFinite(live.observedAt[asset]) || live.observedAt[asset] < open.boundary)) {
      return { ok: false, reason: 'The live prices are older than this market’s opening snapshot, so no estimate is shown.' };
    }
    const startPrices = Object.fromEntries(ASSETS.map(asset => [asset, Number(open.prices[asset]) / 1e8])) as Record<Asset, number>;
    return {
      ok: true,
      basis: {
        startPrices, endTs: market.endsAt / 1000, q: market.q, locked: true,
        label: 'Using this market’s locked opening prices and its real end time.',
      },
    };
  }
  if (!sandbox.startPrices) return { ok: false, reason: 'Waiting for live prices.' };
  return {
    ok: true,
    basis: {
      startPrices: sandbox.startPrices, endTs: sandbox.endTs, q: sandbox.q, locked: false,
      label: 'Hypothetical scenario: month-end horizon, starting from the prices when you opened this page. It does not match any live market.',
    },
  };
}
