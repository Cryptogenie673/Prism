import assert from 'node:assert/strict';
import { test } from 'node:test';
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
