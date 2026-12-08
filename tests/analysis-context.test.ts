import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analysisBasis } from '../src/analysisContext.ts';
import { ASSETS } from '../src/assets.ts';
import type { DemoMarket } from '../src/demoMarkets.ts';
import type { LivePrices } from '../src/priceFeeds.ts';

const T0 = 1_800_000_000_000;
const open = {
  boundary: T0, venue: 'Binance spot' as const, quote: 'USDT' as const,
  prices: { SOL: 14_000_000_000n, BTC: 10_000_000_000_000n, ETH: 350_000_000_000n, BNB: 90_000_000_000n },
};
const market = (patch: Partial<DemoMarket> = {}): DemoMarket => ({
  id: 'm1', timeframe: '15m', startsAt: T0, endsAt: T0 + 15 * 60_000, q: [3, 2, 1, 0], history: [], open, resolution: null, ...patch,
});
const live = (patch: Record<string, unknown> = {}): LivePrices => ({
  source: 'Binance', quote: 'USDT',
  prices: { SOL: 141, BTC: 100_500, ETH: 3_490, BNB: 905 },
  observedAt: Object.fromEntries(ASSETS.map(asset => [asset, T0 + 60_000])) as LivePrices['observedAt'],
  ...patch,
}) as LivePrices;
const sandbox = { startPrices: { SOL: 1, BTC: 2, ETH: 3, BNB: 4 }, endTs: 999, q: [0, 0, 0, 0] };

test('a real market uses its locked opening prices, its real end time and its own LMSR state', () => {
  const result = analysisBasis(market(), live(), sandbox, T0 + 120_000);
  assert.ok(result.ok);
  assert.equal(result.basis.locked, true);
  assert.deepEqual(result.basis.startPrices, { SOL: 140, BTC: 100_000, ETH: 3_500, BNB: 900 });
  assert.equal(result.basis.endTs, (T0 + 15 * 60_000) / 1000);
  assert.deepEqual(result.basis.q, [3, 2, 1, 0]);
});

test('estimates are hidden, not guessed, when the venue or quote differs from the market', () => {
  for (const other of [{ source: 'Binance.US' }, { source: 'CoinGecko', quote: 'USD' }]) {
    const result = analysisBasis(market(), live(other), sandbox, T0 + 120_000);
    assert.equal(result.ok, false);
    assert.match((result as { reason: string }).reason, /settles on Binance spot/);
  }
});

test('estimates are hidden for ended, resolved, stale, or invalid-price markets', () => {
  assert.equal(analysisBasis(market(), live(), sandbox, T0 + 15 * 60_000).ok, false);
  const resolved = market({ resolution: { kind: 'void', reason: 'tie', close: null, at: T0 } });
  assert.equal(analysisBasis(resolved, live(), sandbox, T0 + 120_000).ok, false);
  const stale = live({ observedAt: Object.fromEntries(ASSETS.map(asset => [asset, T0 - 1])) });
  assert.equal(analysisBasis(market(), stale, sandbox, T0 + 120_000).ok, false);
  assert.equal(analysisBasis(market(), live({ prices: { SOL: 0, BTC: 1, ETH: 1, BNB: 1 } }), sandbox, T0 + 120_000).ok, false);
  assert.equal(analysisBasis(market(), live({ prices: { SOL: NaN, BTC: 1, ETH: 1, BNB: 1 } }), sandbox, T0 + 120_000).ok, false);
});

test('with no locked opening snapshot the page falls back to a clearly labelled hypothetical scenario', () => {
  const result = analysisBasis(market({ open: null }), live(), sandbox, T0 + 120_000);
  assert.ok(result.ok);
  assert.equal(result.basis.locked, false);
  assert.match(result.basis.label, /Hypothetical/);
  assert.equal(result.basis.endTs, 999);
  assert.equal(analysisBasis(null, live(), { ...sandbox, startPrices: undefined }, T0).ok, false);
  assert.equal(analysisBasis(null, null, sandbox, T0).ok, false);
});
