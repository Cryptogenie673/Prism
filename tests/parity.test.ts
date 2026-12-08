// Task 2A — helper/app payout parity.
// For 200 random trades, the helper's displayed cost and per-outcome payoff
// (what src/fuzzy.ts runFuzzy exposes to the Analysis panel) must equal the
// app's canonical calculateWeightedTrade / weightedPayout within 1e-6.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSETS } from '../src/assets.ts';
import { runFuzzy } from '../src/fuzzy.ts';
import { calculateWeightedTrade, weightedPayout } from '../src/lmsr.ts';

const TOLERANCE = 1e-6;

// Deterministic xorshift-style generator so failures are reproducible.
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Task 2A: 200 random trades — helper displayed cost/payoff match app math within 1e-6', () => {
  const rnd = makeRng(0x5eed1234);
  const nowTs = 1_700_000_000;
  let checked = 0;

  for (let trade = 0; trade < 200; trade++) {
    // Random book: four outcomes, skewed and varied.
    const q = ASSETS.map(() => Math.floor(rnd() * 2000));
    // Random weights in [0,1], guaranteeing at least one positive slider.
    const weights = ASSETS.map(() => rnd());
    if (!weights.some((w) => w > 0)) weights[0] = 1;
    // Random positive stake.
    const stakeUsd = 1 + rnd() * 500;

    // Equal start/current prices keep fair odds deterministic; cost/payoff do
    // not depend on the simulation anyway.
    const startPrices = Object.fromEntries(ASSETS.map((a) => [a, 100])) as Record<(typeof ASSETS)[number], number>;
    const prices = { ...startPrices };

    const out = runFuzzy({
      assets: ASSETS,
      startPrices,
      prices,
      endTs: nowTs + 3600,
      nowTs,
      q,
      weights,
      stakeUsd,
      paths: 64,
      seed: trade + 1,
    });

    // runFuzzy clamps weights into [0,1]; our inputs are already in range.
    const canonical = calculateWeightedTrade(q, weights, out.shares);

    assert.ok(
      Math.abs(out.cost - canonical.cost) <= TOLERANCE,
      `trade ${trade}: helper cost ${out.cost} vs app cost ${canonical.cost} exceeds ${TOLERANCE}`,
    );

    for (let i = 0; i < ASSETS.length; i++) {
      const expected = weightedPayout(weights, out.shares, i);
      assert.ok(
        Math.abs(out.payoffs[i] - expected) <= TOLERANCE,
        `trade ${trade} outcome ${i}: helper payoff ${out.payoffs[i]} vs app payoff ${expected} exceeds ${TOLERANCE}`,
      );
    }

    // The traded book the helper reports must be the canonical post-trade book.
    for (let i = 0; i < ASSETS.length; i++) {
      assert.ok(
        Math.abs(out.newMarketProbs[i] - canonical.probabilities[i]) <= TOLERANCE,
        `trade ${trade} outcome ${i}: helper post-trade odds drift from app`,
      );
    }

    checked++;
  }

  assert.equal(checked, 200, 'expected 200 random trades to be checked');
});
