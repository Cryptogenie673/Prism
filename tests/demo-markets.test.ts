import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  applyMarketEvidence, countdown, emptyDemoLedger, ensureMarkets, highestReturn, isTradable, marketFor,
  placeDemoTrade, positionResult, SETTLEMENT_GRACE_MS, TIMEFRAMES, timeframeIds, type BoundaryPrices,
} from '../src/demoMarkets.ts';
import { ASSETS, type Asset } from '../src/assets.ts';
import { fetchBoundaryPrices, fetchLivePrices, livePricesFresh, type LivePrices } from '../src/priceFeeds.ts';
import { demoTradeRisk, estimateDemoWinner } from '../src/demoRiskModel.ts';
import { demoPayout, quoteDemoBudget } from '../src/demoTrade.ts';

const now = Date.UTC(2026, 10, 1, 12, 4);
const window = marketFor('5m', now);
function snapshot(boundary: number, values: bigint[]): BoundaryPrices {
  return { boundary, venue: 'Binance spot', quote: 'USDT',
    prices: Object.fromEntries(ASSETS.map((asset, index) => [asset, values[index]])) as Record<Asset, bigint> };
}
const opening = snapshot(window.startsAt, [100n, 1000n, 200n, 100n]);
const closing = snapshot(window.endsAt, [90n, 800n, 150n, 50n]);

test('frontend modules have distinct case-insensitive import paths', () => {
  const paths = new Map<string, string>();
  const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
  for (const filename of readdirSync(new URL('../src/', import.meta.url), { recursive: true })) {
    if (!extension.test(filename)) continue;
    const key = filename.replaceAll('\\', '/').replace(extension, '').toLowerCase();
    const existing = paths.get(key);
    assert.equal(existing, undefined, `Ambiguous import path for ${existing} and ${filename}`);
    paths.set(key, filename);
  }
});

test('ticket and Portfolio risk use exact weighted payouts after rounding and share limits', () => {
  const weights = [0.05, 1, 0.6, 0];
  const quote = quoteDemoBudget([0, 0, 0, 0], weights, 1_000n)!;
  const odds = [0.125, 0.25, 0.125, 0.5];
  const risk = demoTradeRisk(quote.charge, quote.payouts, odds);
  const savedPayouts = ASSETS.map((_, index) => demoPayout(weights, quote.shares, index));
  assert.deepEqual(demoTradeRisk(quote.charge, savedPayouts, odds), risk);
  assert.deepEqual(risk.net, savedPayouts.map(payout => payout - quote.charge));
  assert.equal(risk.maxLoss, quote.charge);
  assert.ok(risk.net[0] < 0n && risk.net[1] > 0n);
  assert.equal(risk.maxProfit, risk.net[1]);
  assert.equal(risk.fairValue, savedPayouts.reduce((total, payout, i) => total + Number(payout) * odds[i], 0));
  assert.equal(risk.expectedValue, risk.fairValue! - Number(quote.charge));
  assert.equal(demoTradeRisk(quote.charge, quote.payouts, null).expectedValue, null);

  const equal = quoteDemoBudget([0, 0, 0, 0], [1, 1, 1, 1], 200_000n)!;
  assert.ok(equal.remainder > 0n);
  assert.deepEqual(demoTradeRisk(equal.charge, equal.payouts, [0.1234, 0.12, 0.7324, 0.0242]),
    { net: [0n, 0n, 0n, 0n], fairValue: Number(equal.charge), expectedValue: 0, maxLoss: 0n, maxProfit: 0n });
});

test('timed-market estimates reject mismatched feeds, pre-open observations and prices at expiry', () => {
  const live: LivePrices = {
    source: 'Binance', quote: 'USDT',
    prices: { SOL: 0.000001, BTC: 0.000010, ETH: 0.000002, BNB: 0.000001 },
    observedAt: { SOL: now, BTC: now, ETH: now, BNB: now },
  };
  const odds = estimateDemoWinner(opening, window.endsAt, live);
  assert.ok(odds && odds.every(probability => probability > 0 && probability < 1));
  assert.ok(Math.abs(odds.reduce((sum, probability) => sum + probability, 0) - 1) < 1e-12);
  assert.deepEqual(estimateDemoWinner(opening, window.endsAt, live), odds);
  assert.equal(estimateDemoWinner(opening, window.endsAt, { ...live, source: 'Binance.US' }), null);
  assert.equal(estimateDemoWinner(opening, window.endsAt, { ...live, source: 'CoinGecko', quote: 'USD' }), null);
  assert.equal(estimateDemoWinner(opening, window.endsAt, {
    ...live, observedAt: { ...live.observedAt, BTC: opening.boundary - 1 }
  }), null);
  assert.equal(estimateDemoWinner(opening, now, live), null);
});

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
  await assert.rejects(fetchBoundaryPrices(boundary, undefined, "Binance spot"), /no valid traded candle/);
  await assert.rejects(fetchBoundaryPrices(boundary + 1), /UTC minute candle/);
});

test('indicative feed expires when even one asset becomes stale', () => {
  const quote: LivePrices = { source: 'Binance', quote: 'USDT', prices: { SOL: 50, BTC: 90_000, ETH: 2_000, BNB: 500 },
    observedAt: { SOL: now, BTC: now, ETH: now, BNB: now - 30_000 } };
  assert.equal(livePricesFresh(quote, now + 30_000), true);
  assert.equal(livePricesFresh(quote, now + 30_001), false);
});

test('a regional denial switches only an unopened snapshot to Binance.US', async ({ mock }) => {
  const boundary = Date.UTC(2025, 10, 1, 12);
  const freshness = 120_000;
  let failUS = false;
  const hosts: string[] = [];
  mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    hosts.push(url.hostname);
    if (url.hostname !== 'api.binance.us') return new Response('', { status: 451 });
    if (failUS) return new Response('', { status: 503 });
    assert.equal(url.searchParams.get('startTime'), String(boundary - 180_000));
    assert.equal(url.searchParams.get('limit'), '3');
    const traded = boundary - freshness;
    const empty = boundary - 60_000;
    return Response.json([
      [traded, '', '', '', '123.45', '1', traded + 59_999, '1', 2],
      [empty, '', '', '', '999', '0', boundary - 1, '0', 0],
    ]);
  });
  const selected = await fetchBoundaryPrices(boundary);
  assert.equal(selected.venue, 'Binance.US spot');
  assert.equal(selected.method, 'last-traded-minute-close-within-three-minutes');
  assert.equal(selected.observedAt?.BNB, boundary - 60_001);
  assert.equal(selected.prices.BNB, 12_345_000_000n);
  failUS = true;
  hosts.length = 0;
  await assert.rejects(fetchBoundaryPrices(boundary, undefined, selected.venue), /HTTP 503/);
  assert.deepEqual(new Set(hosts), new Set(['api.binance.us']));
});

test('a market never settles with a different exchange, quote, or observation method', () => {
  let ledger = applyMarketEvidence(ensureMarkets(emptyDemoLedger(), now), window.id, opening, null, now);
  ledger = placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now);
  const observedAt = Object.fromEntries(ASSETS.map(asset => [asset, window.endsAt - 1])) as Record<Asset, number>;
  const wrongClose = { ...closing, venue: 'Binance.US spot', observedAt,
    method: 'last-traded-minute-close-within-three-minutes' } as const;
  assert.equal(applyMarketEvidence(ledger, window.id, null, wrongClose, window.endsAt), ledger);
  const wrongQuote = { ...closing, quote: 'USD' } as unknown as BoundaryPrices;
  assert.equal(applyMarketEvidence(ledger, window.id, null, wrongQuote, window.endsAt), ledger);
  const wrongMethod = { ...closing, observedAt, method: wrongClose.method };
  assert.equal(applyMarketEvidence(ledger, window.id, null, wrongMethod, window.endsAt), ledger);
  const voided = applyMarketEvidence(ledger, window.id, null, wrongClose, window.endsAt + SETTLEMENT_GRACE_MS);
  assert.equal(voided.markets[window.id].resolution?.kind, 'void');
  assert.equal(voided.balance, 100_000n);
});

test('Kraken is a last opening fallback and only exact completed USD candles can settle its market', async ({ mock }) => {
  let mode: 'normal' | 'empty' | 'provisional' = 'normal';
  const requests: string[] = [];
  mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    requests.push(url.hostname);
    if (url.hostname !== 'api.kraken.com') return new Response('', { status: 451 });
    assert.equal(url.pathname, '/0/public/OHLC');
    assert.equal(url.searchParams.get('interval'), '5');
    const pair = url.searchParams.get('pair')!;
    const close = Number(url.searchParams.get('since')) + 600;
    const start = close - 300;
    const active = [close, '999', '999', '999', '999', '999', '2', 1];
    const traded = [start, '100', '103', '99', close * 1000 === window.endsAt && pair === 'SOLUSD' ? '102' : '100',
      '100', '1', mode === 'empty' && pair === 'BNBUSD' ? 0 : 1];
    const candles = mode === 'provisional' && pair === 'BNBUSD' ? [traded] : [traded, active];
    return Response.json({ error: [], result: { [pair === 'XBTUSD' ? 'XXBTZUSD' : pair]: candles, last: close } });
  });

  const first = await fetchBoundaryPrices(window.startsAt);
  assert.deepEqual([...new Set(requests)], ['data-api.binance.vision', 'api.binance.com', 'api.binance.us', 'api.kraken.com']);
  assert.equal(first.venue, 'Kraken spot');
  assert.equal(first.quote, 'USD');
  assert.equal(first.method, 'previous-five-minute-close');
  assert.equal(first.observedAt?.BNB, window.startsAt - 1);
  assert.equal(first.prices.BNB, 10_000_000_000n);
  let ledger = applyMarketEvidence(ensureMarkets(emptyDemoLedger(), now), window.id, first, null, now);
  ledger = placeDemoTrade(ledger, window.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', now);
  assert.equal(applyMarketEvidence(ledger, window.id, null, closing, window.endsAt), ledger);
  for (const bad of ['empty', 'provisional'] as const) {
    mode = bad;
    requests.length = 0;
    await assert.rejects(fetchBoundaryPrices(window.endsAt, undefined, first.venue), /No committed traded candle/);
    assert.deepEqual([...new Set(requests)], ['api.kraken.com']);
  }
  mode = 'normal';
  const end = await fetchBoundaryPrices(window.endsAt, undefined, first.venue);
  const wrongTimestamp = { ...end, observedAt: { ...end.observedAt!, SOL: window.endsAt - 60_001 } };
  assert.equal(applyMarketEvidence(ledger, window.id, null, wrongTimestamp, window.endsAt), ledger);
  const result = applyMarketEvidence(ledger, window.id, null, end, window.endsAt);
  assert.equal(result.markets[window.id].resolution?.kind, 'winner');
  assert.equal(positionResult(result.positions[0], result.markets[window.id]).status, 'Won');
});

test('Kraken current prices require a complete fresh snapshot and fall back to indicative USD only', async ({ mock }) => {
  let stale = false;
  const timestamp = Date.now();
  mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.hostname === 'api.coingecko.com') {
      return Response.json(Object.fromEntries(['solana', 'bitcoin', 'ethereum', 'binancecoin'].map(id =>
        [id, { usd: 200, last_updated_at: Math.floor(timestamp / 1000) }])));
    }
    assert.equal(url.pathname, '/0/public/Trades');
    const pair = url.searchParams.get('pair')!;
    return Response.json({ error: [], result: { [pair]: [['100', '1', (timestamp - (stale && pair === 'BNBUSD' ? 61_000 : 0)) / 1000]], last: '1' } });
  });
  const fresh = await fetchLivePrices(ASSETS, undefined, 'Kraken spot');
  assert.equal(fresh.source, 'Kraken');
  assert.equal(fresh.prices.SOL, 100);
  assert.equal(fresh.quote, 'USD');
  stale = true;
  const fallback = await fetchLivePrices(ASSETS, undefined, 'Kraken spot');
  assert.equal(fallback.source, 'CoinGecko');
  assert.ok(Object.values(fallback.prices).every(price => price === 200));
});

test('rate limiting honors Retry-After and suppresses further calls to the host', async ({ mock }) => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() - 120_000 });
  const boundary = Date.UTC(2025, 10, 2);
  const requests = mock.method(globalThis, 'fetch', async () =>
    new Response('', { status: 429, headers: { 'Retry-After': '60' } }));
  await assert.rejects(fetchBoundaryPrices(boundary, undefined, 'Binance.US spot'), /HTTP 429/);
  const initial = requests.mock.callCount();
  await assert.rejects(fetchBoundaryPrices(boundary, undefined, 'Binance.US spot'), /waiting before retrying/);
  assert.equal(requests.mock.callCount(), initial);
});

test('local adapter serves exact candles on the browser origin and coalesces duplicate requests', async ({ mock }) => {
  const [{ createServer }, { demoPriceAdapter }] = await Promise.all([
    import('vite'), import('../tools/dev-price-adapter.ts'),
  ]);
  const server = await createServer({ configFile: false, plugins: [demoPriceAdapter()], server: { middlewareMode: true, ws: false } });
  const { createServer: httpServer } = await import('node:http');
  const listener = httpServer(server.middlewares);
  const boundary = Date.UTC(2025, 10, 3);
  const localFetch = globalThis.fetch;
  const upstream = mock.method(globalThis, 'fetch', async () =>
    Response.json([[boundary - 60_000, '', '', '', '456.78', '1', boundary - 1, '1', 3]]));
  try {
    await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
    const address = listener.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}/api/demo-candles?at=${boundary}`;
    const rejected = await localFetch(base + '&venue=invalid');
    assert.equal(rejected.status, 400);
    assert.equal(upstream.mock.callCount(), 0);

    const pinned = base + '&venue=Binance%20spot';
    const responses = await Promise.all([localFetch(pinned), localFetch(pinned)]);
    assert.deepEqual(responses.map(response => response.status), [200, 200]);
    const [a, b] = await Promise.all(responses.map(response => response.json()));
    assert.deepEqual(a, b);
    assert.equal(a.prices.BNB, '45678000000');
    assert.equal(a.observedAt.BNB, boundary - 1);
    assert.equal(upstream.mock.callCount(), 4);
  } finally {
    await new Promise<void>(resolve => listener.close(() => resolve()));
    await server.close();
  }
});

test('Vercel and local Vite use the same candle validation and transport diagnostics', async ({ mock }) => {
  const { GET } = await import('../api/demo-candles.ts');
  const boundary = Date.UTC(2025, 10, 4);
  const request = new Request(`https://example.test/api/demo-candles?at=${boundary}&venue=Binance%20spot`);
  const upstream = mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed', { cause: new Error('network unavailable') });
  });
  const response = await GET(request);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const data = await response.json();
  assert.equal(data.browserFallback, true);
  assert.match(data.error, /server could not connect/);
  const invalid = await GET(new Request('https://example.test/api/demo-candles?at=42'));
  assert.equal(invalid.status, 400);
  assert.equal(upstream.mock.callCount(), 8);
});

test('browser transport retries a server connection failure only on the pinned venue', async ({ mock }) => {
  const { fetchDemoBoundary } = await import('../src/demoPriceClient.ts');
  const boundary = Date.UTC(2025, 10, 5);
  const hosts: string[] = [];
  let allowBrowser = true;
  mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.startsWith('/api/')) {
      assert.match(input, /venue=Binance%2EUS\+spot|venue=Binance\.US\+spot/);
      return Response.json({ error: allowBrowser ? 'Node connection timed out' : 'HTTP 429', browserFallback: allowBrowser },
        { status: 502 });
    }
    hosts.push(new URL(input).hostname);
    return Response.json([[boundary - 60_000, '', '', '', '12.34', '1', boundary - 1, '1', 2]]);
  });
  const signal = new AbortController().signal;
  const snapshot = await fetchDemoBoundary(boundary, signal, 'Binance.US spot');
  assert.equal(snapshot.venue, 'Binance.US spot');
  assert.deepEqual(hosts, Array(4).fill('api.binance.us'));
  allowBrowser = false;
  await assert.rejects(fetchDemoBoundary(boundary, signal, 'Binance.US spot'), /HTTP 429/);
  assert.equal(hosts.length, 4);
});
