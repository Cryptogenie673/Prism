// stress.test.ts — additional adversarial/fuzz suite written during the audit.
// Goal: find inputs that make the pure math leak NaN/Infinity, break invariants,
// or return silently wrong answers. Run with: npx tsx stress.test.ts
import assert from "node:assert/strict";
import { runHelper, digital, cdf, estimateVol, DEFAULT_VOL, DEFAULT_CORR, Market, Asset } from "./tradingHelper";
import { lmsrCost, lmsrPrices, lmsrBasketCost, solveShares, bestPerformerOdds, runFuzzy } from "./fuzzy";

let passed = 0, failed = 0; const failures: string[] = [];
async function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log("  ok   ", name); }
  catch (e: any) { failed++; failures.push(name); console.log("  FAIL ", name, "\n        ", String(e.message).split("\n")[0]); }
}
const close = (a: number, b: number, tol: number, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg}: expected ${b} ±${tol}, got ${a}`);
const finite = (o: any, path = "out") => {
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "number") assert.ok(Number.isFinite(v), `${path}.${k} not finite: ${v}`);
    else if (Array.isArray(v)) v.forEach((x, i) => finite({ [i]: x }, `${path}.${k}[${i}]`));
    else if (v && typeof v === "object") finite(v, `${path}.${k}`);
  }
};
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const A4: Asset[] = ["SOL", "ETH", "BTC", "BNB"];
const NOW = 1_800_000_000, YR = 365 * 24 * 3600;

(async () => {
  console.log("\n[STRESS A] runHelper fuzz — 4000 random markets must stay finite & well-formed");
  await test("random level markets: finite, bounds, shares/cost arithmetic", () => {
    const r = rng(1);
    for (let i = 0; i < 4000; i++) {
      const spot = 10 ** (r() * 8 - 2), strike = 10 ** (r() * 8 - 2);
      const vol = 0.01 + r() * 3, secs = 1 + r() * 100 * YR, yp = r(), stake = r() * 10000;
      const side = r() < 0.5 ? "YES" : "NO";
      const o = runHelper({ market: { kind: "level", asset: "BTC", strike, endTs: NOW + secs }, side, yesPrice: yp, stakeUsd: stake, prices: { BTC: spot }, vols: { ...DEFAULT_VOL, BTC: vol }, corr: DEFAULT_CORR, nowTs: NOW });
      finite(o); assert.ok(o.fairYes >= 0 && o.fairYes <= 1, `fairYes ${o.fairYes}`);
      assert.ok(o.shares >= 0 && o.cost >= 0); close(o.cost, stake, 1e-9); close(o.maxLoss, stake, 1e-9);
      assert.equal(o.chart.length, 61);
      for (const c of o.chart) { assert.ok(Number.isFinite(c.hedged) && Number.isFinite(c.unhedged)); }
    }
  });
  await test("random head-to-head: finiteness, YES/NO symmetry, swap symmetry", () => {
    const r = rng(2);
    for (let i = 0; i < 2000; i++) {
      const pa = 10 ** (r() * 6 - 1), pb = 10 ** (r() * 6 - 1);
      const sa = 10 ** (r() * 6 - 1), sb = 10 ** (r() * 6 - 1);
      const corr = -0.85 + r() * 1.8, secs = 1 + r() * 60 * YR, yp = 0.01 + r() * 0.98;
      const m: Market = { kind: "h2h", a: "SOL", b: "ETH", startA: sa, startB: sb, endTs: NOW + secs };
      const prices = { SOL: pa, ETH: pb };
      const vols = { ...DEFAULT_VOL, SOL: 0.1 + r() * 2, ETH: 0.1 + r() * 2 };
      const y = runHelper({ market: m, side: "YES", yesPrice: yp, stakeUsd: 100, prices, vols, corr, nowTs: NOW });
      const n = runHelper({ market: m, side: "NO", yesPrice: yp, stakeUsd: 100, prices, vols, corr, nowTs: NOW });
      finite(y); finite(n);
      close(y.fairYes, n.fairYes, 1e-9, "YES/NO share the same raw fairYes");
      close(y.edge + n.edge, 0, 1e-9, "edges opposite");
      const sw: Market = { kind: "h2h", a: "ETH", b: "SOL", startA: sb, startB: sa, endTs: NOW + secs };
      const f = runHelper({ market: sw, side: "YES", yesPrice: yp, stakeUsd: 100, prices, vols, corr, nowTs: NOW }).fairYes;
      close(y.fairYes + f, 1, 1e-9, "swap A/B");
      close(y.hedge.legs[0].notionalUsd, y.hedge.legs[1].notionalUsd, 1e-9, "pair legs equal");
    }
  });

  console.log("\n[STRESS B] fuzzy fuzz — 4000 random baskets stay finite & conserve money");
  await test("random baskets: probs sum 1, cost=stake, payoffs=weight*shares, no NaN", () => {
    const r = rng(3);
    for (let i = 0; i < 4000; i++) {
      const n = 2 + Math.floor(r() * 3);
      const assets = A4.slice(0, n);
      const startPrices: any = {}, prices: any = {};
      for (const a of assets) { const sp = 10 ** (r() * 7 - 2); startPrices[a] = sp; prices[a] = sp * (0.2 + r() * 3); }
      const q = assets.map(() => (r() - 0.5) * 400);
      const b = 1 + r() * 500, weights = assets.map(() => r()), stake = r() * 1000;
      const corr = -0.3 + r() * 1.27;
      const o = runFuzzy({ assets, startPrices, prices, q, b, weights, stakeUsd: stake, corr, endTs: NOW + (1 + r() * 100 * YR), nowTs: NOW, paths: 2000, seed: i });
      finite(o);
      close(o.fairProbs.reduce((a, b) => a + b, 0), 1, 1e-9, "fair probs sum");
      close(o.marketProbs.reduce((a, b) => a + b, 0), 1, 1e-9, "market probs sum");
      close(o.newMarketProbs.reduce((a, b) => a + b, 0), 1, 1e-9, "new probs sum");
      close(o.cost, stake, 1e-5, "cost=stake");
      o.payoffs.forEach((p, j) => close(p, Math.max(0, Math.min(1, weights[j])) * o.shares, 1e-7, `payoff ${j}`));
      assert.ok(o.maxLoss <= o.cost + 1e-6, "maxLoss cannot exceed stake");
      close(o.maxMarketMakerLoss, b * Math.log(n), 1e-9, "MM loss bound");
    }
  });

  console.log("\n[STRESS C] LMSR invariants under extremes");
  await test("huge/small b and q: no overflow, probs sum to 1, translation identity", () => {
    for (const b of [1e-6, 0.01, 1, 100, 1e6]) for (const scale of [0, 1e3, 1e6]) {
      const q = [scale, scale + 1, scale - 1, scale];
      assert.ok(Number.isFinite(lmsrCost(q, b)), `cost b=${b} scale=${scale}`);
      close(lmsrPrices(q, b).reduce((a, b) => a + b, 0), 1, 1e-12);
      close(lmsrCost(q.map(x => x + 7), b), lmsrCost(q, b) + 7, 1e-6);
      const c = lmsrCost(q, b), p = lmsrPrices(q, b), h = 1e-3;
      for (let i = 0; i < 4; i++) {
        const u = [...q], d = [...q]; u[i] += h; d[i] -= h;
        close((lmsrCost(u, b) - lmsrCost(d, b)) / (2 * h), p[i], 1e-4 * Math.max(1, b), `grad b=${b}`);
      }
    }
  });
  await test("solveShares accuracy across 3000 random cases", () => {
    const r = rng(4);
    for (let i = 0; i < 3000; i++) {
      const q = [0, 1, 2, 3].map(() => (r() - 0.5) * 300), b = 0.5 + r() * 500;
      const w = [0, 1, 2, 3].map(() => r()), stake = r() * 2000;
      const k = solveShares(q, b, w, stake);
      close(lmsrBasketCost(q, b, w.map(x => x * k)), stake, 1e-5 * Math.max(1, stake));
    }
  });

  console.log("\n[STRESS D] numeric edge cases that should be handled, not silently NaN");
  await test("cdf at infinities / extreme values", () => {
    close(cdf(-1e9), 0, 1e-12); close(cdf(1e9), 1, 1e-12);
    close(cdf(0), 0.5, 1e-9); // A&S approximation has ~5e-10 error at 0 (within its <1e-7 spec)
  });
  await test("digital: spot/strike extremes stay in [0,1]", () => {
    for (const [s, k] of [[1e-12, 1e12], [1e12, 1e-12], [1, 1], [0, 5], [5, 0]] as const) {
      const o = digital(s, k, 0.5, YR);
      assert.ok(o.fairYes >= 0 && o.fairYes <= 1, `digital ${s}/${k} => ${o.fairYes}`);
      assert.ok(Number.isFinite(o.deltaUsdPerShare), `delta ${s}/${k}`);
    }
  });
  await test("estimateVol with zero/negative interval is rejected", () => {
    assert.throws(() => estimateVol([100, 101, 99], 0), /interval/i);
    assert.throws(() => estimateVol([100, 101, 99], -5), /interval/i);
  });
  await test("runHelper with missing live price is rejected clearly (not NaN)", () => {
    assert.throws(() => runHelper({ market: { kind: "level", asset: "BTC", strike: 1, endTs: NOW + YR }, side: "YES", yesPrice: 0.5, stakeUsd: 100, prices: {}, vols: DEFAULT_VOL, corr: DEFAULT_CORR, nowTs: NOW }), /price/i);
  });
  await test("runHelper with out-of-range yesPrice is rejected", () => {
    assert.throws(() => runHelper({ market: { kind: "level", asset: "BTC", strike: 100, endTs: NOW + YR }, side: "YES", yesPrice: 1.5, stakeUsd: 100, prices: { BTC: 100 }, vols: DEFAULT_VOL, corr: DEFAULT_CORR, nowTs: NOW }), /yesPrice|0.*1/i);
  });
  await test("runFuzzy with non-positive liquidity b is rejected", () => {
    const base = { assets: A4, startPrices: { SOL: 140, ETH: 3500, BTC: 100000, BNB: 900 }, prices: { SOL: 140, ETH: 3500, BTC: 100000, BNB: 900 }, endTs: NOW + YR, nowTs: NOW, q: [0, 0, 0, 0], weights: [1, 0.5, 0.3, 0.1], stakeUsd: 50, paths: 1000 };
    assert.throws(() => runFuzzy({ ...base, b: 0 }), /liquidity|positive|b/i);
    assert.throws(() => runFuzzy({ ...base, b: -10 }), /liquidity|positive|b/i);
  });
  await test("bestPerformerOdds with NaN correlation is rejected, not silently wrong", () => {
    assert.throws(() => bestPerformerOdds({ assets: A4, startPrices: { SOL: 1, ETH: 1, BTC: 1, BNB: 1 }, prices: { SOL: 1, ETH: 1, BTC: 1, BNB: 1 }, vols: DEFAULT_VOL, corr: NaN, secondsLeft: YR, paths: 1000 }), /corr|finite|number/i);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log("Failed:", failures.join(" | ")); process.exitCode = 1; }
})();
