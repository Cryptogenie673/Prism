import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyMarketEvidence, countdown, emptyDemoLedger, ensureMarkets, highestReturn, isTradable, marketFor,
  placeDemoTrade, positionResult, SETTLEMENT_GRACE_MS, TIMEFRAMES, timeframeIds, type BoundaryPrices,
} from '../src/demoMarkets.ts';
import { ASSETS, type Asset } from '../src/assets.ts';
import { fetchBoundaryPrices, livePricesFresh, type LivePrices } from '../src/priceFeeds.ts';

const now = Date.UTC(2026, 10, 1, 12, 4);
const window = marketFor('5m', now);
function snapshot(boundary: number, values: bigint[]): BoundaryPrices {
  return { boundary, venue: 'Binance spot', quote: 'USDT',
    prices: Object.fromEntries(ASSETS.map((asset, index) => [asset, values[index]])) as Record<Asset, bigint> };
}
const opening = snapshot(window.startsAt, [100n, 1000n, 200n, 100n]);
const closing = snapshot(window.endsAt, [90n, 800n, 150n, 50n]);

test('all four timeframes align to UTC and roll to independent books at their exact expiry', () => {
  let ledger = ensureMarkets(emptyDemoLedger(), now);
  assert.equal(Object.keys(ledger.markets).length, 4);
  for (const id of timeframeIds) {
    const market = marketFor(id, now);
    assert.equal(market.startsAt % TIMEFRAMES[id].ms, 0);
    assert.equal(market.endsAt - market.startsAt, TIMEFRAMES[id].ms);
    assert.equal(marketFor(id, market.endsAt - 1).id, market.id);
    const next = marketFor(id, market.endsAt);
    assert.equal(next.startsAt, market.endsAt);
    assert.notEqual(next.id, market.id);
    assert.equal(countdown(market.endsAt, market.endsAt - 1), '00:01');
    assert.equal(countdown(market.endsAt, market.endsAt), '00:00');
  }
  ledger = applyMarketEvidence(ledger, window.id, opening, null, now);
  ledger = placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now);
  assert.ok(ledger.markets[window.id].q[0] > 0);
  assert.deepEqual(ledger.markets[marketFor('15m', now).id].q, [0, 0, 0, 0]);
  assert.throws(() => placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now), /market changed/);
  assert.throws(() => placeDemoTrade(ledger, window.id, 1, 1_000n, [1, 0, 0, 0], 'SOL', window.endsAt), /no longer open/);
  assert.deepEqual(ensureMarkets(ledger, window.endsAt).markets[marketFor('5m', window.endsAt).id].q, [0, 0, 0, 0]);
});

test('settlement compares exact relative returns including negative returns and exact top ties', () => {
  assert.equal(highestReturn(opening, closing), 'SOL');
  assert.equal(highestReturn(opening, snapshot(window.endsAt, [90n, 900n, 150n, 50n])), null);
  assert.equal(highestReturn(opening, snapshot(window.endsAt, [90n, 900n, 210n, 50n])), 'ETH');
});

test('settlement credits wins, weighted payouts and losses once', () => {
  let ledger = applyMarketEvidence(ensureMarkets(emptyDemoLedger(), now), window.id, opening, null, now);
  ledger = placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now);
  ledger = placeDemoTrade(ledger, window.id, 1, 1_000n, [0.6, 0, 1, 0], 'Weighted', now);
  ledger = placeDemoTrade(ledger, window.id, 2, 1_000n, [0, 1, 0, 0], 'BTC', now);
  assert.equal(ledger.balance, 97_000n);
  const result = applyMarketEvidence(ledger, window.id, null, closing, window.endsAt);
  const [loser, weighted, winner] = result.positions;
  const market = result.markets[window.id];
  assert.equal(market.open, opening);
  assert.equal(market.resolution?.close, closing);
  assert.deepEqual(positionResult(loser, market), { status: 'Lost', payout: 0n, net: -1_000n });
  assert.equal(positionResult(weighted, market).status, 'Won');
  const partialPayout = positionResult(weighted, market).payout ?? 0n;
  const fullPayout = positionResult(winner, market).payout ?? 0n;
  assert.ok(partialPayout > weighted.cost && partialPayout < fullPayout);
  assert.equal(result.balance, ledger.balance + fullPayout + partialPayout);
  assert.equal(applyMarketEvidence(result, window.id, null, closing, window.endsAt + 10), result);
});

test('ties and unavailable or mismatched evidence refund exactly once after expiry', () => {
  let ledger = applyMarketEvidence(ensureMarkets(emptyDemoLedger(), now), window.id, opening, null, now);
  assert.ok(isTradable(ledger.markets[window.id], now));
  ledger = placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now);
  const tie = snapshot(window.endsAt, [90n, 900n, 150n, 50n]);
  const invalid = { ...closing, boundary: window.endsAt - 60_000 };
  const deadline = window.endsAt + SETTLEMENT_GRACE_MS;

  assert.equal(applyMarketEvidence(ledger, window.id, null, invalid, deadline - 1), ledger);
  for (const [candidate, time, reason] of [[tie, window.endsAt, 'tie'], [invalid, deadline, 'unavailable'],
    [null, deadline, 'unavailable']] as const) {
    const result = applyMarketEvidence(ledger, window.id, null, candidate, time);
    const market = result.markets[window.id];
    assert.equal(market.resolution?.kind === 'void' && market.resolution.reason, reason);
    assert.deepEqual(positionResult(result.positions[0], market), { status: 'Refunded', payout: 1_000n, net: 0n });
    assert.equal(result.balance, 100_000n);
    assert.equal(applyMarketEvidence(result, window.id, null, closing, deadline + 1), result);
  }
  const unopened = ensureMarkets(emptyDemoLedger(), now);
  assert.equal(isTradable(unopened.markets[window.id], now), false);
  assert.equal(applyMarketEvidence(unopened, window.id, null, closing, deadline).markets[window.id].resolution?.kind, 'void');
});

test('boundary validation rejects incomplete or mistimed exchange candles and retries the same venue', async ({ mock }) => {
  const boundary = Date.UTC(2025, 10, 1);
  const hosts = new Set<string>();
  let invalid = false;
  mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    hosts.add(url.hostname);
    assert.equal(url.searchParams.get('interval'), '1m');
    assert.equal(url.searchParams.get('startTime'), String(boundary - 60_000));
    assert.equal(url.searchParams.get('endTime'), String(boundary - 1));
    if (url.hostname === 'data-api.binance.vision') return new Response('', { status: 403 });
    const bad = invalid && url.searchParams.get('symbol') === 'SOLUSDT';
    return Response.json([[boundary - 60_000, '', '', '', '1.23456789', '1', boundary - (bad ? 2 : 1), '1', 1]]);
  });
  const evidence = await fetchBoundaryPrices(boundary);
  assert.deepEqual([...hosts], ['data-api.binance.vision', 'api.binance.com']);
  assert.equal(evidence.quote, 'USDT');
  assert.equal(evidence.prices.SOL, 123_456_789n);
  invalid = true;
  await assert.rejects(fetchBoundaryPrices(boundary), /Invalid boundary candle/);
  await assert.rejects(fetchBoundaryPrices(boundary + 1), /UTC minute boundary/);
});

test('indicative feed expires when even one asset becomes stale', () => {
  const quote: LivePrices = { source: 'Binance', quote: 'USDT', prices: { SOL: 50, BTC: 90_000, ETH: 2_000, BNB: 500 },
    observedAt: { SOL: now, BTC: now, ETH: now, BNB: now - 30_000 } };
  assert.equal(livePricesFresh(quote, now + 30_000), true);
  assert.equal(livePricesFresh(quote, now + 30_001), false);
});
