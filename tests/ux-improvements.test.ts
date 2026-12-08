import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ASSETS } from '../src/assets.ts';
import { INITIAL_DEMO_BALANCE, INITIAL_SIM_BALANCE } from '../src/demoTrade.ts';
import {
  emptySimLedger, placeSimTrade, settleSimRound, simulatedReturns, simulatedWinner,
} from '../src/simStore.ts';

test('simulation uses a separate starting balance and its own storage database', () => {
  assert.notEqual(INITIAL_SIM_BALANCE, INITIAL_DEMO_BALANCE);
  const store = readFileSync(new URL('../src/simStore.ts', import.meta.url), 'utf8');
  const demoStore = readFileSync(new URL('../src/demoStore.ts', import.meta.url), 'utf8');
  assert.match(store, /fuzzy-sim-v1/);
  assert.match(demoStore, /fuzzy-demo-v1/);
  assert.doesNotMatch(store, /demoTransaction|emptyDemoLedger/);
});

test('simulated returns are deterministic and have a single highest winner', () => {
  for (const id of [1, 2, 3, 7, 99]) {
    assert.deepEqual(simulatedReturns(id), simulatedReturns(id));
    const returns = simulatedReturns(id);
    assert.equal(returns.length, ASSETS.length);
    const maximum = Math.max(...returns);
    assert.equal(returns.filter(value => value === maximum).length, 1);
    assert.equal(ASSETS.indexOf(simulatedWinner(returns)), returns.indexOf(maximum));
  }
  assert.deepEqual(simulatedReturns(1), [2.1, -0.4, 0.8, -1.2]);
  assert.equal(simulatedWinner(simulatedReturns(1)), 'SOL');
});

test('simulation places the exact displayed quote and credits the stored payout once', () => {
  const weights = [0.15, 0, 1, 0];
  const payouts = [1234n, 0n, 2222n, 0n];
  const active = { weights, shares: 5, charge: 1000n, payouts: [...payouts] };
  const placed = placeSimTrade(emptySimLedger(), active);
  assert.equal(placed.balance, INITIAL_SIM_BALANCE - 1000n);
  assert.deepEqual(placed.active?.payouts, payouts);
  const settled = settleSimRound(placed, 1_700_000_000_000);
  assert.equal(settled.active, null);
  assert.equal(settled.rounds.length, 1);
  assert.equal(settled.balance, INITIAL_SIM_BALANCE - 1000n + payouts[0]);
  assert.equal(settled.rounds[0].winner, 'SOL');
  // A second settlement without a new position is rejected rather than double-crediting.
  assert.throws(() => settleSimRound(settled, 1_700_000_000_001));
});

test('simulated balances never underflow by rejecting oversized quotes', () => {
  const ledger = emptySimLedger();
  assert.throws(() => placeSimTrade(ledger, {
    weights: [1, 0, 0, 0], shares: 1, charge: INITIAL_SIM_BALANCE + 1n, payouts: [0n, 0n, 0n, 0n],
  }));
});

test('profit and loss colour convention is green up and red down', () => {
  const ux = readFileSync(new URL('../src/ux.css', import.meta.url), 'utf8');
  assert.match(ux, /--pnl-up:\s*#c5f36b/);
  assert.match(ux, /--pnl-down:\s*#ef4444/);
  assert.match(ux, /\.pnl-up\s*\{\s*color:\s*var\(--pnl-up\)/);
  assert.match(ux, /\.pnl-down\s*\{\s*color:\s*var\(--pnl-down\)/);
});
