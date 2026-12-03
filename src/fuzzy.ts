// fuzzy.ts: logic for Fuzzy Markets (confidence-weighted basket bets on an N-way LMSR market).
// A "60% on ETH" weight means: buy 0.6 × k ETH shares (each pays $1 if ETH wins),
// where k is chosen so the whole basket costs exactly the user's stake.
 
import { DEFAULT_CORR, DEFAULT_VOL } from "./tradingHelper";
import type { Asset } from "./tradingHelper";
 
const YEAR_SEC = 365 * 24 * 3600;
 
// ---------- LMSR ----------
// Cost function C(q) = b * ln(sum exp(q_i / b)), computed with log-sum-exp so big q can't overflow.
export function lmsrCost(q: number[], b: number): number {
  const m = Math.max(...q.map((x) => x / b));
  return b * (m + Math.log(q.reduce((s, x) => s + Math.exp(x / b - m), 0)));
}
 
export function lmsrPrices(q: number[], b: number): number[] {
  const m = Math.max(...q.map((x) => x / b));
  const e = q.map((x) => Math.exp(x / b - m));
  const sum = e.reduce((a, c) => a + c, 0);
  return e.map((x) => x / sum);
}
 
// Exact cost of buying `delta[i]` shares of every outcome (not the sum of today's prices).
export function lmsrBasketCost(q: number[], b: number, delta: number[]): number {
  return lmsrCost(q.map((x, i) => x + delta[i]), b) - lmsrCost(q, b);
}
 
// Find the share multiplier k so that buying k * weights costs `stake`.
export function solveShares(q: number[], b: number, weights: number[], stake: number): number {
  const p = lmsrPrices(q, b);
  const slope = weights.reduce((s, w, i) => s + w * p[i], 0); // cost >= k * slope (convexity)
  if (stake <= 0 || slope <= 0) return 0;
  let lo = 0, hi = stake / slope;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (lmsrBasketCost(q, b, weights.map((w) => w * mid)) < stake) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
 
// ---------- "Best performer" odds via simulation ----------
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
 
// Cholesky factor of an equicorrelation matrix (every pair has correlation rho).
function cholEqui(n: number, rho: number): number[][] {
  const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : rho)));
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = a[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
  }
  return L;
}
 
export interface WinOdds { probs: number[]; stderr: number[] }
 
// Probability that each asset has the biggest % gain since the market started.
export function bestPerformerOdds(o: {
  assets: Asset[]; startPrices: Record<Asset, number>; prices: Record<Asset, number>;
  vols: Record<Asset, number>; corr: number; secondsLeft: number; paths?: number; seed?: number;
}): WinOdds {
  const n = o.assets.length;
  if (n < 2) throw new Error("Need at least 2 assets");
  if (!Number.isFinite(o.corr)) throw new Error("corr must be a finite number");
  for (const a of o.assets) {
    if (!(o.prices[a] > 0) || !(o.startPrices[a] > 0)) throw new Error(`Missing or invalid price for ${a}`);
    if (!(o.vols[a] > 0)) throw new Error(`Missing or invalid volatility for ${a}`);
  }
  const ratio0 = o.assets.map((a) => o.prices[a] / o.startPrices[a]); // % change so far, as a ratio
  if (o.secondsLeft <= 0) {
    const w = ratio0.indexOf(Math.max(...ratio0));
    return { probs: ratio0.map((_, i) => (i === w ? 1 : 0)), stderr: new Array(n).fill(0) };
  }
  const N = o.paths ?? 20000, T = o.secondsLeft / YEAR_SEC, r = rng(o.seed ?? 12345);
  const rho = Math.min(Math.max(o.corr, -1 / (n - 1) + 0.01), 0.97);
  const L = cholEqui(n, rho);
  const sig = o.assets.map((a) => o.vols[a]);
  const wins = new Array(n).fill(0);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  for (let p = 0; p < N; p++) {
    const e = Array.from({ length: n }, gauss);
    let best = -1, bi = 0;
    for (let i = 0; i < n; i++) {
      let z = 0; for (let k = 0; k <= i; k++) z += L[i][k] * e[k];
      const v = ratio0[i] * Math.exp(-0.5 * sig[i] * sig[i] * T + sig[i] * Math.sqrt(T) * z);
      if (v > best) { best = v; bi = i; }
    }
    wins[bi]++;
  }
  const probs = wins.map((w) => w / N);
  return { probs, stderr: probs.map((p) => Math.sqrt((p * (1 - p)) / N)) };
}
 
// ---------- Full helper ----------
export interface FuzzyInput {
  assets: Asset[];
  startPrices: Record<Asset, number>;
  prices: Record<Asset, number>;
  vols?: Record<Asset, number>;
  corr?: number;
  endTs: number;
  nowTs?: number;
  q: number[]; // shares outstanding per outcome in the LMSR market
  b: number; // LMSR liquidity
  weights: number[]; // 0..1 per outcome
  stakeUsd: number;
  paths?: number;
  seed?: number;
}
 
export interface FuzzyOutput {
  marketProbs: number[];
  fairProbs: number[];
  stderr: number[];
  edges: number[]; // fair - market per outcome
  newMarketProbs: number[]; // prices after your trade
  shares: number;
  cost: number;
  payoffs: number[]; // dollars received if outcome i wins
  profits: number[]; // payoff - cost
  expectedValue: number;
  probProfit: number;
  maxLoss: number;
  maxWin: number;
  singlePick: { index: number; expectedValue: number; probProfit: number; maxLoss: number; maxWin: number };
  maxMarketMakerLoss: number;
  warnings: string[];
}
 
export function runFuzzy(inp: FuzzyInput): FuzzyOutput {
  const n = inp.assets.length;
  if (n < 2) throw new Error("Need at least 2 outcomes");
  if ([inp.q.length, inp.weights.length].some((l) => l !== n)) throw new Error("q and weights must match assets");
  if (!(Number.isFinite(inp.b) && inp.b > 0)) throw new Error("Liquidity b must be a positive number");
  if (!Number.isFinite(inp.stakeUsd) || inp.stakeUsd < 0) throw new Error("stakeUsd must be a non-negative number");
  if (inp.q.some((x) => !Number.isFinite(x))) throw new Error("q shares must be finite numbers");
  for (const a of inp.assets) {
    if (!(inp.prices[a] > 0) || !(inp.startPrices[a] > 0)) throw new Error(`Missing price for ${a}`);
  }
  const vols = inp.vols ?? DEFAULT_VOL;
  const now = inp.nowTs ?? Date.now() / 1000;
  const w = inp.weights.map((x) => Math.min(Math.max(Number.isFinite(x) ? x : 0, 0), 1));
  const warnings: string[] = [];
 
  const marketProbs = lmsrPrices(inp.q, inp.b);
  const { probs: fairProbs, stderr } = bestPerformerOdds({
    assets: inp.assets, startPrices: inp.startPrices, prices: inp.prices, vols, corr: inp.corr ?? DEFAULT_CORR,
    secondsLeft: inp.endTs - now, paths: inp.paths, seed: inp.seed,
  });
 
  const evaluate = (weights: number[]) => {
    const k = solveShares(inp.q, inp.b, weights, inp.stakeUsd);
    const delta = weights.map((x) => x * k);
    const cost = k > 0 ? lmsrBasketCost(inp.q, inp.b, delta) : 0;
    const payoffs = delta;
    const profits = payoffs.map((p) => p - cost);
    const ev = payoffs.reduce((s, p, i) => s + p * fairProbs[i], 0) - cost;
    const pp = profits.reduce((s, pr, i) => s + (pr > 1e-9 ? fairProbs[i] : 0), 0);
    return { k, cost, payoffs, profits, ev, pp, maxLoss: -Math.min(...profits), maxWin: Math.max(...profits) };
  };
 
  const main = evaluate(w);
  const top = w.indexOf(Math.max(...w));
  const one = evaluate(w.map((_, i) => (i === top ? 1 : 0)));
 
  const newQ = inp.q.map((x, i) => x + w[i] * main.k);
  if (main.k === 0 && inp.stakeUsd > 0) warnings.push("All weights are 0, so there is nothing to buy. Raise at least one slider.");
  if (inp.endTs - now <= 0) warnings.push("This market has ended. Odds are now fixed by the final prices.");
  if (marketProbs.some((p) => p < 0.02 || p > 0.98)) warnings.push("An outcome is priced near 0% or 100%, so there is little room to profit on it.");
  warnings.push("Weights cut the size of your loss when your pick misses, and they cut your win by the same logic. They do not raise expected profit.");
  warnings.push("Odds come from a simulation with assumed volatility and correlation. Treat them as a guide.");
 
  return {
    marketProbs, fairProbs, stderr,
    edges: fairProbs.map((f, i) => f - marketProbs[i]),
    newMarketProbs: lmsrPrices(newQ, inp.b),
    shares: main.k, cost: main.cost, payoffs: main.payoffs, profits: main.profits,
    expectedValue: main.ev, probProfit: main.pp, maxLoss: main.maxLoss, maxWin: main.maxWin,
    singlePick: { index: top, expectedValue: one.ev, probProfit: one.pp, maxLoss: one.maxLoss, maxWin: one.maxWin },
    maxMarketMakerLoss: inp.b * Math.log(n), warnings,
  };
}
