import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSETS } from '../src/assets.ts';
import { demoPayout, formatCredits, parseCredits, quoteDemoBudget } from '../src/demoTrade.ts';
import { maximumLoss, parseAmount } from '../src/tradeAmounts.ts';
import { runFuzzy } from '../src/fuzzy.ts';
import { fetchLivePrices } from '../src/priceFeeds.ts';
import {
  LIQUIDITY,
  calculateTrade,
  calculateWeightedTrade,
  combinedProbability,
  cost,
  probabilities,
  weightedPayout,
  weightedValue
} from '../src/lmsr.ts';

function assertClose(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`
  );
}

test('a new four-outcome market starts at uniform prices and b ln(4) cost', () => {
  const q = [0, 0, 0, 0];

  assert.deepEqual(probabilities(q), [0.25, 0.25, 0.25, 0.25]);
  assertClose(cost(q), LIQUIDITY * Math.log(4));
});

test('large positions retain finite costs and normalized prices', () => {
  const q = [1_000_000, 1_000_100, 999_900, 1_000_000];
  const prices = probabilities(q);

  assert.ok(prices.every(price => Number.isFinite(price) && price > 0));
  assertClose(prices.reduce((total, price) => total + price, 0), 1);
  assert.equal(Math.max(...prices), prices[1]);
  assertClose(cost(q), 1_000_000 + cost([0, 100, -100, 0]), 1e-9);
});

test('standard selections match binary weights', () => {
  const q = [10, 20, 30, 40];
  const selected = [0, 2];
  const weights = [1, 0, 1, 0];

  assert.deepEqual(calculateWeightedTrade(q, weights, 10), calculateTrade(q, selected, 10));
  assertClose(weightedValue(q, weights), combinedProbability(q, selected));
});

test('custom weights are independent exposures and prices reflect the resulting trade', () => {
  const q = [0, 0, 0, 0];
  const weights = [1, 0.3, 0.6, 0.1];
  const trade = calculateWeightedTrade(q, weights, 20);
  const exponentials = [0.2, 0.06, 0.12, 0.02].map(Math.exp);
  const sum = exponentials.reduce((total, value) => total + value, 0);

  assert.deepEqual(trade.newQ, [20, 6, 12, 2]);
  assert.deepEqual(q, [0, 0, 0, 0]);
  assert.deepEqual(weights, [1, 0.3, 0.6, 0.1]);
  assertClose(trade.cost, LIQUIDITY * Math.log(sum / 4));
  trade.probabilities.forEach((price, index) => {
    assertClose(price, exponentials[index] / sum);
  });
  assertClose(weightedValue(q, weights), 0.5);
});

test('zero exposure previews cost nothing and uniform exposure preserves prices', () => {
  const q = [10, 0, 30, 25];
  const noExposure = calculateWeightedTrade(q, [0, 0, 0, 0], 10);
  const uniformExposure = calculateWeightedTrade(q, [0.5, 0.5, 0.5, 0.5], 10);

  assert.equal(noExposure.cost, 0);
  assert.deepEqual(noExposure.newQ, q);
  assertClose(uniformExposure.cost, 5);
  assert.deepEqual(uniformExposure.probabilities, probabilities(q));
});

test('settlement pays only the winning outcome’s weight times quantity', () => {
  const weights = [1, 0, 0.6, 0.1];

  assert.equal(weightedPayout(weights, 20, 0), 20);
  assert.equal(weightedPayout(weights, 20, 1), 0);
  assert.equal(weightedPayout(weights, 20, 2), 12);
  assert.equal(weightedPayout(weights, 20, 3), 2);
});

test('weighted trades reject invalid weights and quantities', () => {
  const q = [0, 0, 0, 0];

  for (const weights of [[1], [-0.1, 0, 0, 0], [1.1, 0, 0, 0], [NaN, 0, 0, 0], [Infinity, 0, 0, 0]]) {
    assert.throws(() => calculateWeightedTrade(q, weights, 10), /Invalid weighted prediction/);
  }

  for (const quantity of [0, -1, NaN, Infinity]) {
    assert.throws(() => calculateWeightedTrade(q, [1, 0, 0, 0], quantity), /Invalid weighted prediction/);
  }
});

test('Analysis derives basket quotes and every payoff from canonical LMSR functions', () => {
  const prices = { SOL: 150, BTC: 90_000, ETH: 3_000, BNB: 600 };
  const books = [[0, 0, 0, 0], [15, 45, 85, 125], [350, 25, 17, 93]];
  const selections = [[1, 0, 1, 0], [1, 0.6, 0.25, 0], [0.25, 0.25, 0.25, 0.25]];
  for (const q of books) {
    for (const weights of selections) {
      const budget = 10;
      const basket = runFuzzy({
        assets: ASSETS, q, weights, prices, startPrices: prices,
        stakeUsd: budget, paths: 32, nowTs: 1000, endTs: 2000,
      });
      const quoted = calculateWeightedTrade(q, weights, basket.shares);
      assert.ok(basket.cost <= budget);
      assertClose(basket.cost, budget);
      assert.equal(basket.cost, quoted.cost);
      assert.deepEqual(basket.marketProbs, probabilities(q));
      assert.deepEqual(basket.newMarketProbs, quoted.probabilities);
      for (const [i, asset] of ASSETS.entries()) {
        assert.equal(basket.payoffs[i], weightedPayout(weights, basket.shares, i), asset);
        assert.equal(basket.profits[i], basket.payoffs[i] - basket.cost, asset);
      }
    }
  }
});

test('Analysis falls back as a whole snapshot and rejects stale or untimestamped quotes', async ({ mock }) => {
  const now = Date.now();
  const coinGecko = { bitcoin: 90000, ethereum: 3000, solana: 150, binancecoin: 600 };
  let fresh = true;
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://data-api.binance.vision/') || url.startsWith('https://api.binance.com/')) {
      const stale = url.includes('BNBUSDT');
      return Response.json([{ price: '123', time: now - (stale ? 120_000 : 0) }]);
    }
    return Response.json(Object.fromEntries(Object.entries(coinGecko).map(([id, usd]) =>
      [id, { usd, last_updated_at: fresh ? Math.floor(now / 1000) : undefined }])));
  });
  const result = await fetchLivePrices(ASSETS);
  assert.equal(result.source, 'CoinGecko');
  assert.equal(result.quote, 'USD');
  assert.deepEqual(result.prices, { SOL: 150, BTC: 90000, ETH: 3000, BNB: 600 });
  assert.equal(fetchMock.mock.callCount(), 9);
  fresh = false;
  await assert.rejects(fetchLivePrices(ASSETS), /Binance:.*CoinGecko:.*observation time/);
});

test('demo budget quotes charge exactly 10 credits where supported and preserve payout parity', () => {
  const q = [75, 20, 15, 50];
  for (const weights of [[1, 0, 0, 0], [1, 0, 1, 0], [1, 0.6, 0, 0.25], [1, 1, 1, 1]]) {
    const budget = parseCredits('10');
    const quote = quoteDemoBudget(q, weights, budget);
    assert.ok(quote);
    assert.equal(formatCredits(quote.charge), '10.00');
    assert.equal(quote.remainder, 0n);
    const canonical = calculateWeightedTrade(q, weights, quote.shares);
    assert.ok(canonical.cost <= 10 + 1e-12);
    assert.deepEqual(quote.probabilities, canonical.probabilities);
    assert.deepEqual(quote.payouts, weights.map((_, winner) => demoPayout(weights, quote.shares, winner)));
    assert.equal(maximumLoss(quote.charge, quote.payouts),
      weights.every(weight => weight === 1) ? 0n : quote.charge - quote.payouts.reduce((a, b) => a < b ? a : b));
  }
});

test('demo precision and limits keep the charge within the budget at both extremes', () => {
  const q = [0, 0, 0, 0];
  const weights = [1, 0, 0, 0];
  assert.equal(quoteDemoBudget(q, weights, 0n), null);
  assert.equal(quoteDemoBudget(q, [0, 0, 0, 0], 100n), null);
  for (const input of ['0.001', '-1', '1e4', '90071992547409.92']) assert.throws(() => parseCredits(input));
  assert.equal(quoteDemoBudget(q, weights, parseCredits('.01'))?.charge, 1n);
  const quote = quoteDemoBudget(q, weights, parseCredits('9999999'));
  assert.ok(quote);
  assert.equal(quote.shares, 1000);
  assert.equal(quote.charge + quote.remainder, parseCredits('9999999'));
  assert.ok(quote.remainder > 0n);
  assert.equal(demoPayout([0.6], 0.0166, 0), 0n);
  assert.equal(demoPayout([0.6], 0.0167, 0), 1n);
  assert.equal(parseAmount('10.000001', { label: 'USDC', decimals: 6, max: 2n ** 64n - 1n }), 10_000_001n);
});
