import assert from "node:assert/strict";
import { lmsrCost, lmsrPrices, lmsrBasketCost, solveShares, bestPerformerOdds, runFuzzy } from "./fuzzy";
import { runHelper, DEFAULT_VOL, Asset } from "./tradingHelper";
 
let passed = 0, failed = 0; const failures: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log("  ok   ", name); }
  catch (e: any) { failed++; failures.push(name); console.log("  FAIL ", name, "\n        ", String(e.message).split("\n")[0]); }
}
const close = (a: number, b: number, tol: number, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ±${tol}, got ${a}`);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
 
const NOW = 1_800_000_000, DAYS = 30;
const A4: Asset[] = ["SOL", "ETH", "BTC", "BNB"];
const START = { SOL: 140, ETH: 3500, BTC: 100000, BNB: 900 } as Record<Asset, number>;
const mk = (o: any = {}) => ({
  assets: A4, startPrices: START, prices: { ...START }, endTs: NOW + DAYS * 86400, nowTs: NOW,
  q: [0, 0, 0, 0], b: 100, weights: [1, 0.6, 0.3, 0.1], stakeUsd: 50, ...o,
});
 
(async () => {
console.log("\n[1] LMSR");
await test("prices sum to 1 and equal q gives uniform prices", () => {
  close(sum(lmsrPrices([3, -2, 7, 0], 50)), 1, 1e-12);
  for (const p of lmsrPrices([5, 5, 5, 5], 20)) close(p, 0.25, 1e-12);
});
await test("C(0) = b ln N (the market maker's maximum subsidy)", () => {
  close(lmsrCost([0, 0, 0, 0], 100), 100 * Math.log(4), 1e-9); close(lmsrCost([0, 0], 10), 10 * Math.log(2), 1e-12);
});
await test("price equals gradient of cost (finite difference)", () => {
  const q = [10, 40, -5, 22], b = 60, p = lmsrPrices(q, b), h = 1e-4;
  for (let i = 0; i < 4; i++) { const u = [...q], d = [...q]; u[i] += h; d[i] -= h; close((lmsrCost(u, b) - lmsrCost(d, b)) / (2 * h), p[i], 1e-6); }
});
await test("translation: C(q + c) = C(q) + c", () => { const q = [1, 9, 4, 2]; close(lmsrCost(q.map((x) => x + 7), 30), lmsrCost(q, 30) + 7, 1e-9); });
await test("huge q does not overflow (q=1e5, b=100)", () => {
  const q = [1e5, 1e5 + 50, 1e5 - 20, 1e5]; assert.ok(Number.isFinite(lmsrCost(q, 100))); close(sum(lmsrPrices(q, 100)), 1, 1e-12);
});
await test("buying an outcome raises its price, lowers the others", () => {
  const b = 100, p0 = lmsrPrices([0, 0, 0, 0], b), p1 = lmsrPrices([30, 0, 0, 0], b);
  assert.ok(p1[0] > p0[0]); for (let i = 1; i < 4; i++) assert.ok(p1[i] < p0[i]);
});
await test("path independence: buying A then B costs the same as A+B together", () => {
  const q = [4, 8, 1, 0], b = 40, a = [10, 0, 0, 0], c = [0, 6, 3, 0];
  const first = lmsrBasketCost(q, b, a), second = lmsrBasketCost(q.map((x, i) => x + a[i]), b, c);
  close(first + second, lmsrBasketCost(q, b, a.map((x, i) => x + c[i])), 1e-9);
});
await test("market maker loss never exceeds b ln N across 300 random trade sequences", () => {
  const r = rng(5); const b = 80, N = 4;
  for (let run = 0; run < 300; run++) {
    let q = [0, 0, 0, 0], collected = 0;
    for (let t = 0; t < 25; t++) { const d = q.map(() => (r() < 0.5 ? r() * 60 : 0)); collected += lmsrBasketCost(q, b, d); q = q.map((x, i) => x + d[i]); }
    for (let w = 0; w < N; w++) assert.ok(q[w] - collected <= b * Math.log(N) + 1e-9, `run ${run}`);
  }
});
 
console.log("\n[2] Solving for shares");
await test("basket cost equals the stake (1e-6) across many weights/stakes/markets", () => {
  const r = rng(11);
  for (let i = 0; i < 200; i++) {
    const q = [0, 1, 2, 3].map(() => r() * 100), w = [0, 1, 2, 3].map(() => r()), stake = 1 + r() * 500, b = 20 + r() * 300;
    const k = solveShares(q, b, w, stake); close(lmsrBasketCost(q, b, w.map((x) => x * k)), stake, 1e-6);
  }
});
await test("more stake buys more shares; zero stake or zero weights buy nothing", () => {
  const w = [1, 0.6, 0.3, 0.1]; assert.ok(solveShares([0, 0, 0, 0], 100, w, 100) > solveShares([0, 0, 0, 0], 100, w, 50));
  assert.equal(solveShares([0, 0, 0, 0], 100, w, 0), 0); assert.equal(solveShares([0, 0, 0, 0], 100, [0, 0, 0, 0], 50), 0);
});
await test("in a fresh 4-way market 1 share of one outcome costs ≈ $0.25 for tiny trades", () => {
  close(solveShares([0, 0, 0, 0], 1e6, [1, 0, 0, 0], 0.25), 1, 1e-3);
});
await test("a bigger trade has price impact: avg price per share rises with size", () => {
  const w = [1, 0, 0, 0], small = 5 / solveShares([0, 0, 0, 0], 100, w, 5), big = 80 / solveShares([0, 0, 0, 0], 100, w, 80);
  assert.ok(big > small);
});
 
console.log("\n[3] Best-performer odds (simulation)");
await test("probabilities sum to 1; identical assets share odds equally (within 4 se)", () => {
  const same = { SOL: 0.7, ETH: 0.7, BTC: 0.7, BNB: 0.7 } as Record<Asset, number>, one = { SOL: 100, ETH: 100, BTC: 100, BNB: 100 } as Record<Asset, number>;
  const o = bestPerformerOdds({ assets: A4, startPrices: one, prices: one, vols: same, corr: 0.5, secondsLeft: 30 * 86400, paths: 80000 });
  close(sum(o.probs), 1, 1e-12); o.probs.forEach((p, i) => close(p, 0.25, 4 * o.stderr[i]));
});
await test("an asset already ahead is more likely to win; one behind less likely", () => {
  const o = bestPerformerOdds({ assets: A4, startPrices: START, prices: { ...START, SOL: 154, ETH: 3325 }, vols: DEFAULT_VOL, corr: 0.8, secondsLeft: 10 * 86400 });
  assert.ok(o.probs[0] > o.probs[2] && o.probs[1] < o.probs[2]);
});
await test("2 assets: simulation agrees with the head-to-head formula (SOL vs ETH)", () => {
  for (const [pa, pb] of [[140, 3500], [154, 3500], [126, 3500]] as const) {
    const px = { SOL: pa, ETH: pb } as Record<Asset, number>, st = { SOL: 140, ETH: 3500 } as Record<Asset, number>;
    const o = bestPerformerOdds({ assets: ["SOL", "ETH"], startPrices: st, prices: px, vols: DEFAULT_VOL, corr: 0.8, secondsLeft: 14 * 86400, paths: 300000, seed: 3 });
    const f = runHelper({ market: { kind: "h2h", a: "SOL", b: "ETH", startA: 140, startB: 3500, endTs: NOW + 14 * 86400 }, side: "YES", yesPrice: 0.5, stakeUsd: 1, prices: { SOL: pa, ETH: pb }, vols: DEFAULT_VOL, corr: 0.8, nowTs: NOW }).fairYes;
    close(o.probs[0], f, 4 * o.stderr[0], `SOL ${pa}`);
  }
});
await test("expired market is decided by final prices (stderr 0)", () => {
  const o = bestPerformerOdds({ assets: A4, startPrices: START, prices: { ...START, BNB: 990 }, vols: DEFAULT_VOL, corr: 0.8, secondsLeft: -5 });
  assert.deepEqual(o.probs, [0, 0, 0, 1]); assert.deepEqual(o.stderr, [0, 0, 0, 0]);
});
await test("same seed gives identical results; different seed differs slightly", () => {
  const a = runFuzzy(mk()), b = runFuzzy(mk()), c = runFuzzy(mk({ seed: 999 }));
  assert.deepEqual(a.fairProbs, b.fairProbs); assert.notDeepEqual(a.fairProbs, c.fairProbs); close(a.fairProbs[0], c.fairProbs[0], 0.03);
});
await test("extreme correlations (-0.3, 0.97, 5, -5) stay finite and sum to 1", () => {
  for (const corr of [-0.3, 0.97, 5, -5]) { const o = runFuzzy(mk({ corr })); assert.ok(o.fairProbs.every(Number.isFinite)); close(sum(o.fairProbs), 1, 1e-12); }
});
 
console.log("\n[4] Fuzzy basket maths");
await test("payoffs are weight × shares; profit = payoff − cost; cost = stake", () => {
  const o = runFuzzy(mk());
  o.payoffs.forEach((p, i) => close(p, [1, 0.6, 0.3, 0.1][i] * o.shares, 1e-9));
  o.profits.forEach((p, i) => close(p, o.payoffs[i] - o.cost, 1e-9)); close(o.cost, 50, 1e-6);
});
await test("max win = payoff(top weight) − cost; max loss = cost − payoff(lowest weight)", () => {
  const o = runFuzzy(mk()); close(o.maxWin, o.payoffs[0] - o.cost, 1e-9); close(o.maxLoss, o.cost - o.payoffs[3], 1e-9);
});
await test("a basket with all weights > 0 can never lose the full stake (the Fuzzy promise)", () => {
  const o = runFuzzy(mk()); assert.ok(o.maxLoss < o.cost);
  const one = runFuzzy(mk({ weights: [1, 0, 0, 0] })); close(one.maxLoss, one.cost, 1e-9);
});
await test("weights are scale-free on cost: [1,.6,.3,.1] and [.5,.3,.15,.05] differ only in size, not shape", () => {
  const a = runFuzzy(mk()), b = runFuzzy(mk({ weights: [0.5, 0.3, 0.15, 0.05] }));
  a.payoffs.forEach((p, i) => close(p / a.payoffs[0], b.payoffs[i] / b.payoffs[0], 1e-9));
});
await test("when the market already equals fair odds, a small basket has ≈ zero expected value", () => {
  const f = runFuzzy(mk({ paths: 200000 })).fairProbs, bb = 5000;
  const q = f.map((p) => bb * Math.log(p)); // makes LMSR prices equal the fair odds
  for (let i = 0; i < 4; i++) close(lmsrPrices(q, bb)[i], f[i], 1e-9);
  const o = runFuzzy(mk({ q, b: bb, stakeUsd: 10, paths: 200000 })); assert.ok(Math.abs(o.expectedValue) < 0.05, String(o.expectedValue));
});
await test("backing the underpriced outcome has higher EV than backing the overpriced one", () => {
  const base = runFuzzy(mk()); const under = base.edges.indexOf(Math.max(...base.edges)), over = base.edges.indexOf(Math.min(...base.edges));
  const wU = [0, 0, 0, 0], wO = [0, 0, 0, 0]; wU[under] = 1; wO[over] = 1;
  assert.ok(runFuzzy(mk({ weights: wU })).expectedValue > runFuzzy(mk({ weights: wO })).expectedValue);
});
await test("probability of profit = sum of fair odds of outcomes where profit > 0 (hand check)", () => {
  const o = runFuzzy(mk()); let expect = 0; o.profits.forEach((p, i) => { if (p > 0) expect += o.fairProbs[i]; }); close(o.probProfit, expect, 1e-12);
});
await test("diversifying raises chance of profit vs all-in on the same top pick", () => {
  const o = runFuzzy(mk({ weights: [1, 0.9, 0.9, 0.9] })); assert.ok(o.probProfit >= o.singlePick.probProfit - 1e-12);
});
await test("single-pick comparison is the top-weighted outcome, one-hot, same stake", () => {
  const o = runFuzzy(mk({ weights: [0.2, 0.9, 0.1, 0.3] })); assert.equal(o.singlePick.index, 1);
  const manual = runFuzzy(mk({ weights: [0, 1, 0, 0] })); close(o.singlePick.expectedValue, manual.expectedValue, 1e-9);
});
await test("price impact: new market probs sum to 1 and weighted outcomes rise", () => {
  const o = runFuzzy(mk({ stakeUsd: 400 })); close(sum(o.newMarketProbs), 1, 1e-12); assert.ok(o.newMarketProbs[0] > o.marketProbs[0]);
});
await test("max market-maker loss = b ln N", () => close(runFuzzy(mk({ b: 250 })).maxMarketMakerLoss, 250 * Math.log(4), 1e-9));
 
console.log("\n[5] Edge cases");
await test("all-zero weights: no shares, no NaN, warns", () => {
  const o = runFuzzy(mk({ weights: [0, 0, 0, 0] })); assert.equal(o.shares, 0); assert.equal(o.cost, 0);
  assert.ok(o.warnings.some((w) => /nothing to buy/.test(w))); assert.ok([o.expectedValue, o.maxLoss, o.maxWin, o.probProfit].every(Number.isFinite));
});
await test("out-of-range / NaN weights are clamped", () => {
  const o = runFuzzy(mk({ weights: [5, -2, NaN, 0.5] })); close(o.payoffs[0] / o.shares, 1, 1e-9); assert.equal(o.payoffs[1], 0); assert.equal(o.payoffs[2], 0);
});
await test("zero stake is safe", () => { const o = runFuzzy(mk({ stakeUsd: 0 })); assert.equal(o.shares, 0); assert.ok(Number.isFinite(o.expectedValue)); });
await test("input validation: <2 outcomes, length mismatch, missing price", () => {
  assert.throws(() => runFuzzy(mk({ assets: ["SOL"], q: [0], weights: [1] })), /at least 2/);
  assert.throws(() => runFuzzy(mk({ weights: [1, 1] })), /match/);
  assert.throws(() => runFuzzy(mk({ prices: { ...START, BNB: 0 } })), /Missing price/);
});
await test("works for 2, 3 and 4 outcomes; heavily skewed market stays finite", () => {
  for (const n of [2, 3, 4]) { const as = A4.slice(0, n); const o = runFuzzy(mk({ assets: as, q: new Array(n).fill(0), weights: as.map(() => 0.5) })); close(sum(o.fairProbs), 1, 1e-12); }
  const o = runFuzzy(mk({ q: [900, 0, 0, 0], b: 100 })); assert.ok(o.marketProbs.every(Number.isFinite) && Number.isFinite(o.cost));
  assert.ok(o.warnings.some((w) => /near 0%/.test(w)));
});
await test("expired market warns and pays the actual winner", () => {
  const o = runFuzzy(mk({ nowTs: NOW + 99 * 86400, prices: { ...START, ETH: 4000 } })); assert.equal(o.fairProbs[1], 1); assert.ok(o.warnings.some((w) => /ended/.test(w)));
});
 
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log("Failed:", failures.join(" | ")); process.exit(1); }
})();
