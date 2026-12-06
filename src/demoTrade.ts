import { calculateWeightedTrade, weightedPayout } from './lmsr.ts';
import { formatAmount, parseAmount } from './tradeAmounts.ts';

const SHARE_SCALE = 10_000;
const MAX_SHARE_TICKS = 1_000 * SHARE_SCALE;
const CENTS_PER_CREDIT = 100;
const creditUnit = { label: 'credits', decimals: 2, max: BigInt(Number.MAX_SAFE_INTEGER) };
export const INITIAL_DEMO_BALANCE = 100_000n;
// Simulation is a completely separate, clearly labelled sandbox with its own starting balance.
// It never reads or writes the demo ledger above.
export const INITIAL_SIM_BALANCE = 10_000n;

export function parseCredits(value: string): bigint {
  return parseAmount(value, creditUnit);
}

export function formatCredits(amount: bigint): string {
  return formatAmount(amount, creditUnit.decimals, creditUnit.decimals);
}

export function demoPayout(weights: number[], shares: number, winner: number): bigint {
  // Share ticks and whole-percent weights give at most six fractional credit digits.
  const millionths = BigInt(Math.round(weightedPayout(weights, shares, winner) * 1_000_000));
  return millionths / 10_000n;
}

export function quoteDemoBudget(q: number[], weights: number[], budget: bigint) {
  if (budget <= 0n || !weights.some(weight => weight > 0)) return null;

  const equalWeights = weights.every(weight => weight === weights[0]);
  function charge(ticks: number) {
    // A parallel shift costs exactly its per-outcome delta, without subtraction noise.
    if (equalWeights) return BigInt(Math.ceil(ticks * Math.round(weights[0] * 100) / SHARE_SCALE));
    const delta = calculateWeightedTrade(q, weights, ticks / SHARE_SCALE).cost;
    return BigInt(Math.max(1, Math.ceil(delta * CENTS_PER_CREDIT)));
  }

  let low = 0;
  let high = MAX_SHARE_TICKS;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (charge(middle) <= budget) low = middle;
    else high = middle - 1;
  }
  if (low === 0) return null;

  const shares = low / SHARE_SCALE;
  const trade = calculateWeightedTrade(q, weights, shares);
  const actualCharge = charge(low);
  return {
    shares, charge: actualCharge, remainder: budget - actualCharge,
    newQ: trade.newQ, probabilities: trade.probabilities,
    payouts: weights.map((_, i) => demoPayout(weights, shares, i)),
  };
}
