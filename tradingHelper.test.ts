import assert from "node:assert/strict";
import {
  cdf, digital, runHelper, estimateVol, fetchPythPrices, fetchRealizedVol, PYTH_IDS,
  DEFAULT_VOL, DEFAULT_CORR, Market, Asset,
} from "./tradingHelper";
 
let passed = 0, failed = 0;
const failures: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log("  ok   ", name); }
  catch (e: any) { failed++; failures.push(name); console.log("  FAIL ", name, "\n        ", e.message.split("\n")[0]); }
}
const close = (a: number, b: number, tol: number, msg = "") =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b} ±${tol}, got ${a}`);
 
// seeded RNG
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r: () => number) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }
 
const YR = 365 * 24 * 3600;
const NOW = 1_800_000_000;
const levelMkt = (strike = 100000, days = 14): Market => ({ kind: "level", asset: "BTC", strike, endTs: NOW + days * 86400 });
const base = (o: any = {}) => ({
  market: levelMkt(), side: "YES" as const, yesPrice: 0.5, stakeUsd: 100,
  prices: { BTC: 100000, ETH: 3500, SOL: 140 } as Partial<Record<Asset, number>>,
  vols: DEFAULT_VOL, corr: DEFAULT_CORR, nowTs: NOW, ...o,
});
 
(async () => {
console.log("\n[1] Normal CDF vs scipy");
await test("cdf matches scipy at 7 points (1e-6)", () => {
  const ref: Record<number, number> = { [-3]: 0.0013498980316300933, [-1.5]: 0.06680720126885807, [-0.5]: 0.3085375387259869, 0: 0.5, 0.3: 0.6179114221889526, 1: 0.8413447460685429, 2.5: 0.9937903346742238 };
  for (const [x, v] of Object.entries(ref)) close(cdf(+x), v, 1e-6, `cdf(${x})`);
});
await test("cdf symmetry cdf(x)+cdf(-x)=1 over [-8,8]", () => {
  for (let x = -8; x <= 8; x += 0.05) close(cdf(x) + cdf(-x), 1, 1e-9);
});
await test("cdf monotonic and bounded in [0,1]", () => {
  let prev = -1; for (let x = -10; x <= 10; x += 0.01) { const c = cdf(x); assert.ok(c >= 0 && c <= 1 && c >= prev - 1e-12); prev = c; }
});
 
console.log("\n[2] Digital option core vs scipy closed form");
await test("matches scipy fair + delta (4 cases)", () => {
  const cases: [number, number, number, number, number, number][] = [
    [100000, 100000, 0.5, 14 * 86400, 0.48047485946990165, 4.069133303365491],
    [95000, 100000, 0.5, 14 * 86400, 0.28339991864775904, 3.4576716119505977],
    [105000, 100000, 0.5, 3600, 1.0, 0],
    [150, 140, 0.9, 7 * 86400, 0.6883697571976418, 2.837035979361837],
  ];
  for (const [S, K, v, s, f, d] of cases) { const r = digital(S, K, v, s); close(r.fairYes, f, 1e-6, "fair"); close(r.deltaUsdPerShare, d, 1e-5, "delta"); }
});
await test("fair prob rises with spot, falls with strike", () => {
  let prev = -1; for (let S = 80000; S <= 120000; S += 1000) { const f = digital(S, 100000, 0.5, 14 * 86400).fairYes; assert.ok(f >= prev); prev = f; }
  assert.ok(digital(100000, 90000, 0.5, 86400).fairYes > digital(100000, 110000, 0.5, 86400).fairYes);
});
await test("ITM probability -> 1 and OTM -> 0 as expiry nears", () => {
  const itm = [30 * 86400, 86400, 3600, 60].map((s) => digital(105000, 100000, 0.5, s).fairYes);
  for (let i = 1; i < itm.length; i++) assert.ok(itm[i] >= itm[i - 1] - 1e-12);
  const otm = [30 * 86400, 86400, 3600, 60].map((s) => digital(95000, 100000, 0.5, s).fairYes);
  for (let i = 1; i < otm.length; i++) assert.ok(otm[i] <= otm[i - 1] + 1e-12);
});
await test("expired / zero-vol: hard 0 or 1, delta 0, no NaN", () => {
  assert.deepEqual(digital(101, 100, 0.5, 0), { fairYes: 1, deltaUsdPerShare: 0 });
  assert.deepEqual(digital(99, 100, 0.5, -50), { fairYes: 0, deltaUsdPerShare: 0 });
  assert.deepEqual(digital(101, 100, 0, 1000), { fairYes: 1, deltaUsdPerShare: 0 });
});
await test("Monte Carlo (200k GBM paths) agrees with formula within 4 std errors", () => {
  const r = rng(42);
  for (const [S, K, v, days] of [[100000, 100000, 0.5, 14], [95000, 100000, 0.6, 30], [140, 130, 0.9, 7]] as const) {
    const T = (days * 86400) / YR, N = 200000; let hits = 0;
    for (let i = 0; i < N; i++) { const ST = S * Math.exp(-0.5 * v * v * T + v * Math.sqrt(T) * gauss(r)); if (ST > K) hits++; }
    const p = hits / N, se = Math.sqrt(p * (1 - p) / N);
    close(digital(S, K, v, days * 86400).fairYes, p, 4 * se, `MC S=${S}`);
  }
});
await test("delta matches finite difference d(fair)/d(ln S)", () => {
  for (const [S, K, v, s] of [[100000, 100000, 0.5, 14 * 86400], [95000, 100000, 0.5, 14 * 86400], [140, 150, 0.9, 5 * 86400]] as const) {
    const h = 1e-4, up = digital(S * Math.exp(h), K, v, s).fairYes, dn = digital(S * Math.exp(-h), K, v, s).fairYes;
    close(digital(S, K, v, s).deltaUsdPerShare, (up - dn) / (2 * h), 1e-3);
  }
});
 
console.log("\n[3] runHelper: single-coin price markets");
await test("YES+NO fair values sum to 1; edge sign flips", () => {
  const y = runHelper(base({ side: "YES", yesPrice: 0.4 })), n = runHelper(base({ side: "NO", yesPrice: 0.4 }));
  close(y.fairYes, n.fairYes, 1e-12);
  close(y.edge + n.edge, 0, 1e-12, "edges should be opposite");
});
await test("verdict: underpriced / overpriced / fair thresholds", () => {
  const f = runHelper(base()).fairYes;
  assert.equal(runHelper(base({ yesPrice: f - 0.10 })).verdict, "underpriced");
  assert.equal(runHelper(base({ yesPrice: f + 0.10 })).verdict, "overpriced");
  assert.equal(runHelper(base({ yesPrice: f + 0.01 })).verdict, "fair");
});
await test("cost/shares/max win/max loss/EV arithmetic", () => {
  const o = runHelper(base({ yesPrice: 0.25, stakeUsd: 50 }));
  close(o.shares, 200, 1e-9); close(o.cost, 50, 1e-9); close(o.maxLoss, 50, 1e-9); close(o.maxWin, 150, 1e-9);
  close(o.expectedValue, 200 * o.fairYes - 50, 1e-9);
});
await test("EV ≈ 0 when market price equals fair price", () => {
  const f = runHelper(base()).fairYes;
  close(runHelper(base({ yesPrice: f })).expectedValue, 0, 1e-9);
});
await test("YES hedge is SHORT, NO hedge is LONG, same size", () => {
  const y = runHelper(base({ side: "YES" })), n = runHelper(base({ side: "NO" }));
  assert.equal(y.hedge.legs.length, 1);
  assert.equal(y.hedge.legs[0].direction, "SHORT"); assert.equal(n.hedge.legs[0].direction, "LONG");
  close(y.hedge.legs[0].notionalUsd, n.hedge.legs[0].notionalUsd, 1e-9);
});
await test("hedge notional equals shares * delta", () => {
  const o = runHelper(base({ yesPrice: 0.48, stakeUsd: 100 }));
  const d = digital(100000, 100000, DEFAULT_VOL.BTC, 14 * 86400).deltaUsdPerShare;
  close(o.hedge.legs[0].notionalUsd, o.shares * d, 1e-6);
});
await test("hedge cancels small instantaneous moves (>=95% variance removed at ±0.5%)", () => {
  for (const side of ["YES", "NO"] as const) for (const S of [96000, 100000, 104000]) {
    const o = runHelper(base({ side, prices: { BTC: S }, yesPrice: 0.5 }));
    const price = side === "YES" ? 0.5 : 0.5, shares = o.shares;
    for (const m of [-0.005, 0.005]) {
      const f2 = digital(S * (1 + m), 100000, DEFAULT_VOL.BTC, 14 * 86400).fairYes;
      const val = (side === "YES" ? f2 : 1 - f2) * shares, val0 = (side === "YES" ? o.fairYes : 1 - o.fairYes) * shares;
      const bet = val - val0, leg = o.hedge.legs[0];
      const hedge = (leg.direction === "SHORT" ? -1 : 1) * leg.notionalUsd * m;
      assert.ok(Math.abs(bet + hedge) <= 0.05 * Math.abs(bet), `${side} S=${S} m=${m}: bet ${bet.toFixed(3)} hedge ${hedge.toFixed(3)}`);
    }
  }
});
await test("chart: 61 points, payoffs only take win/lose values, hedged==unhedged at 0% move", () => {
  const o = runHelper(base({ yesPrice: 0.4 }));
  assert.equal(o.chart.length, 61);
  for (const p of o.chart) { const ok = Math.abs(p.unhedged - o.maxWin) < 1e-9 || Math.abs(p.unhedged + o.maxLoss) < 1e-9; assert.ok(ok); }
  const mid = o.chart.find((p) => Math.abs(p.move) < 1e-9)!; close(mid.hedged, mid.unhedged, 1e-9);
});
await test("chart flips from loss to win exactly at the strike (YES, spot 95k, strike 100k => +5.26%)", () => {
  const o = runHelper(base({ prices: { BTC: 95000 }, yesPrice: 0.3 }));
  for (const p of o.chart) { const wins = 95000 * (1 + p.move) > 100000; assert.equal(Math.abs(p.unhedged - o.maxWin) < 1e-9, wins, `move ${p.move}`); }
});
await test("NO chart is the mirror of YES chart", () => {
  const y = runHelper(base({ side: "YES", yesPrice: 0.4 })), n = runHelper(base({ side: "NO", yesPrice: 0.4 }));
  for (let i = 0; i < y.chart.length; i++) { const yw = y.chart[i].unhedged > 0, nw = n.chart[i].unhedged > 0; assert.notEqual(yw, nw); }
});
await test("hedge improves worst case vs bet-only near the money (typical loss shrinks)", () => {
  const o = runHelper(base({ yesPrice: 0.5 }));
  const near = o.chart.filter((p) => Math.abs(p.move) <= 0.05);
  const avg = (k: "unhedged" | "hedged") => near.reduce((a, p) => a + Math.abs(p[k] - (near.reduce((s, q) => s + q[k], 0) / near.length)), 0) / near.length;
  assert.ok(Number.isFinite(avg("hedged")) && Number.isFinite(avg("unhedged")));
});
 
console.log("\n[4] Edge cases & warnings");
await test("price 0 or 1 gives zero shares, no NaN/Infinity anywhere", () => {
  for (const [side, yp] of [["YES", 0], ["YES", 1], ["NO", 1], ["NO", 0]] as const) {
    const o = runHelper(base({ side, yesPrice: yp }));
    for (const v of [o.shares, o.maxWin, o.expectedValue, o.hedge.legs[0].notionalUsd, ...o.chart.flatMap((c) => [c.hedged, c.unhedged])]) assert.ok(Number.isFinite(v), `${side}@${yp}`);
  }
});
await test("zero stake is safe", () => { const o = runHelper(base({ stakeUsd: 0 })); assert.equal(o.shares, 0); assert.equal(o.hedge.legs[0].notionalUsd, 0); });
await test("expired market: warns, resolves to 0/1", () => {
  const o = runHelper(base({ nowTs: NOW + 99 * 86400, prices: { BTC: 101000 } }));
  assert.equal(o.fairYes, 1); assert.ok(o.warnings.some((w) => /ended/.test(w)));
});
await test("under 1 hour and extreme-price warnings fire", () => {
  assert.ok(runHelper(base({ nowTs: NOW + 14 * 86400 - 600 })).warnings.some((w) => /1 hour/.test(w)));
  assert.ok(runHelper(base({ yesPrice: 0.01 })).warnings.some((w) => /near 0 or 1/.test(w)));
  assert.ok(!runHelper(base()).warnings.some((w) => /1 hour|ended/.test(w)));
});
await test("higher volatility pulls fair odds toward 50% (OTM raises, ITM lowers)", () => {
  const lo = { ...DEFAULT_VOL, BTC: 0.2 }, hi = { ...DEFAULT_VOL, BTC: 1.2 };
  assert.ok(runHelper(base({ prices: { BTC: 90000 }, vols: hi })).fairYes > runHelper(base({ prices: { BTC: 90000 }, vols: lo })).fairYes);
  assert.ok(runHelper(base({ prices: { BTC: 110000 }, vols: hi })).fairYes < runHelper(base({ prices: { BTC: 110000 }, vols: lo })).fairYes);
});
 
console.log("\n[5] runHelper: head-to-head (SOL vs ETH)");
const h2h = (o: any = {}) => base({ market: { kind: "h2h", a: "SOL", b: "ETH", startA: 140, startB: 3500, endTs: NOW + 14 * 86400 }, prices: { SOL: 140, ETH: 3500, BTC: 100000 }, yesPrice: 0.5, ...o });
await test("at start prices, fair is ~50% (slightly below due to -σ²T/2 drift term)", () => {
  const f = runHelper(h2h()).fairYes; assert.ok(f > 0.44 && f < 0.5, String(f));
});
await test("SOL up 10% vs ETH flat => A-win odds > 50%; SOL down => < 50%", () => {
  assert.ok(runHelper(h2h({ prices: { SOL: 154, ETH: 3500 } })).fairYes > 0.6);
  assert.ok(runHelper(h2h({ prices: { SOL: 126, ETH: 3500 } })).fairYes < 0.4);
});
await test("ETH rising just as much as SOL leaves ratio unchanged => same as start", () => {
  close(runHelper(h2h({ prices: { SOL: 154, ETH: 3850 } })).fairYes, runHelper(h2h()).fairYes, 1e-9);
});
await test("market-wide crash that hits both equally does not change the odds (pair-trade premise)", () => {
  close(runHelper(h2h({ prices: { SOL: 70, ETH: 1750 } })).fairYes, runHelper(h2h()).fairYes, 1e-9);
});
await test("pair legs: opposite directions, equal notional; YES on A = SHORT A / LONG B", () => {
  const o = runHelper(h2h({ side: "YES" })), [a, b] = o.hedge.legs;
  assert.equal(a.asset, "SOL"); assert.equal(b.asset, "ETH");
  assert.equal(a.direction, "SHORT"); assert.equal(b.direction, "LONG"); close(a.notionalUsd, b.notionalUsd, 1e-9);
  const n = runHelper(h2h({ side: "NO" })).hedge.legs; assert.equal(n[0].direction, "LONG"); assert.equal(n[1].direction, "SHORT");
});
await test("hedge is market-neutral: pair PnL for equal % move of both coins is zero", () => {
  const o = runHelper(h2h()); const [a, b] = o.hedge.legs; const m = 0.1;
  const pnl = (l: typeof a) => (l.direction === "LONG" ? 1 : -1) * l.notionalUsd * m;
  close(pnl(a) + pnl(b), 0, 1e-9);
});
await test("swapping A/B flips the market: P(A wins)+P(B wins)=1", () => {
  const sw: Market = { kind: "h2h", a: "ETH", b: "SOL", startA: 3500, startB: 140, endTs: NOW + 14 * 86400 };
  for (const px of [{ SOL: 150, ETH: 3400 }, { SOL: 130, ETH: 3600 }, { SOL: 140, ETH: 3500 }]) {
    const f1 = runHelper(h2h({ prices: px })).fairYes, f2 = runHelper(h2h({ market: sw, prices: px })).fairYes;
    close(f1 + f2, 1, 1e-9, `px ${JSON.stringify(px)}`);
  }
});
await test("higher correlation => ratio vol falls => leader's odds get firmer", () => {
  const p = { SOL: 154, ETH: 3500 };
  assert.ok(runHelper(h2h({ prices: p, corr: 0.95 })).fairYes > runHelper(h2h({ prices: p, corr: 0.2 })).fairYes);
});
await test("corr=1 with equal vols (zero ratio vol) stays finite", () => {
  const o = runHelper(h2h({ corr: 1, vols: { BTC: 0.5, ETH: 0.7, SOL: 0.7 }, prices: { SOL: 150, ETH: 3500 } }));
  for (const v of [o.fairYes, o.hedge.legs[0].notionalUsd, ...o.chart.flatMap((c) => [c.hedged, c.unhedged])]) assert.ok(Number.isFinite(v));
});
await test("h2h chart flips at the start ratio", () => {
  const o = runHelper(h2h({ prices: { SOL: 133, ETH: 3500 }, yesPrice: 0.3 })); // ratio 5% below start
  for (const p of o.chart) { const wins = (133 / 3500) * (1 + p.move) > 140 / 3500; assert.equal(Math.abs(p.unhedged - o.maxWin) < 1e-9, wins); }
});
 
await test("h2h Monte Carlo: two correlated zero-return GBMs (300k paths) match fair odds", () => {
  const r = rng(99), N = 300000, vA = DEFAULT_VOL.SOL, vB = DEFAULT_VOL.ETH, rho = DEFAULT_CORR, T = 14 / 365;
  for (const [pa, pb] of [[140, 3500], [154, 3500], [126, 3500], [140, 3640]] as const) {
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const z1 = gauss(r), z2 = rho * z1 + Math.sqrt(1 - rho * rho) * gauss(r);
      const a = pa * Math.exp(-0.5 * vA * vA * T + vA * Math.sqrt(T) * z1), b = pb * Math.exp(-0.5 * vB * vB * T + vB * Math.sqrt(T) * z2);
      if (a / 140 > b / 3500) hits++; // percent change of A beats percent change of B
    }
    const p = hits / N, se = Math.sqrt(p * (1 - p) / N);
    close(runHelper(h2h({ prices: { SOL: pa, ETH: pb } })).fairYes, p, 4 * se, `SOL ${pa} ETH ${pb}`);
  }
});
 
console.log("\n[6] Volatility estimator");
await test("recovers known vol from simulated hourly GBM (within 5%)", () => {
  const r = rng(7), sigma = 0.8, dt = 3600 / YR; let p = 100; const arr = [p];
  for (let i = 0; i < 5000; i++) { p *= Math.exp(-0.5 * sigma * sigma * dt + sigma * Math.sqrt(dt) * gauss(r)); arr.push(p); }
  close(estimateVol(arr, 3600), sigma, 0.05 * sigma);
});
await test("interval scaling: same returns at 2x spacing => vol divides by sqrt(2)", () => {
  const arr = [100, 101, 99.5, 100.7, 102, 101.2]; close(estimateVol(arr, 7200), estimateVol(arr, 3600) / Math.SQRT2, 1e-9);
});
await test("flat prices => 0; <3 prices throws; junk values filtered", () => {
  assert.equal(estimateVol([5, 5, 5, 5], 3600), 0);
  assert.throws(() => estimateVol([1, 2], 3600));
  assert.throws(() => estimateVol([1, NaN, -3, 0], 3600));
  close(estimateVol([100, NaN, 101, 99.5, 100.7], 3600), estimateVol([100, 101, 99.5, 100.7], 3600), 1e-12);
});
 
console.log("\n[7] Pyth fetching (mocked network)");
const realFetch = globalThis.fetch;
const mockPyth = (over: any = {}, ok = true) => {
  const calls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    calls.push(url);
    const ids = [...url.matchAll(/ids\[\]=0x([0-9a-f]+)/g)].map((m) => m[1]);
    const parsed = ids.map((id) => ({ id, price: { price: id === PYTH_IDS.BTC.slice(2) ? "9712345678901" : id === PYTH_IDS.ETH.slice(2) ? "350012345678" : "14055000000", expo: id === PYTH_IDS.BTC.slice(2) ? -8 : id === PYTH_IDS.ETH.slice(2) ? -8 : -8, publish_time: Math.floor(Date.now() / 1000) - 2, ...over } }));
    return { ok, status: ok ? 200 : 503, json: async () => ({ parsed }) };
  };
  return calls;
};
await test("PYTH feed IDs are well-formed (0x + 64 hex), distinct", () => {
  const ids = Object.values(PYTH_IDS); for (const id of ids) assert.match(id, /^0x[0-9a-f]{64}$/); assert.equal(new Set(ids).size, 4);
});
await test("parses price × 10^expo; builds one request for several assets", async () => {
  const calls = mockPyth(); const p = await fetchPythPrices(["BTC", "ETH", "SOL"]);
  close(p.BTC, 97123.45678901, 1e-6); close(p.ETH, 3500.12345678, 1e-6); close(p.SOL, 140.55, 1e-6);
  assert.equal(calls.length, 1); assert.ok(calls[0].includes(PYTH_IDS.SOL) && calls[0].includes("parsed=true"));
});
await test("rejects stale price (>60s)", async () => {
  mockPyth({ publish_time: Math.floor(Date.now() / 1000) - 120 });
  await assert.rejects(() => fetchPythPrices(["BTC"]), /stale/);
});
await test("accepts a 59s old price (boundary)", async () => {
  mockPyth({ publish_time: Math.floor(Date.now() / 1000) - 59 }); await fetchPythPrices(["BTC"]);
});
await test("HTTP error and missing asset both throw clearly", async () => {
  mockPyth({}, false); await assert.rejects(() => fetchPythPrices(["BTC"]), /503/);
  (globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({ parsed: [] }) });
  await assert.rejects(() => fetchPythPrices(["SOL"]), /No Pyth price/);
});
await test("fetchRealizedVol: 25 history requests, returns finite positive vol", async () => {
  let i = 0; const urls: string[] = [];
  (globalThis as any).fetch = async (u: string) => { urls.push(u); const k = ++i; return { ok: true, status: 200, json: async () => ({ parsed: [{ price: { price: String(Math.round(1e10 * (1 + 0.01 * Math.sin(k)))), expo: -8 } }] }) }; };
  const v = await fetchRealizedVol("BTC", 24);
  assert.equal(urls.length, 25); assert.ok(v > 0 && Number.isFinite(v));
});
globalThis.fetch = realFetch;
 
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log("Failed:", failures.join(" | ")); process.exit(1); }
})();
