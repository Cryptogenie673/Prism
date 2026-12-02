// priceFeeds.test.ts — unit tests with mocked fetch + an optional live smoke test.
// Run with: npx tsx priceFeeds.test.ts   (set LIVE=1 to also hit the real APIs)
import assert from "node:assert/strict";
import {
  fetchLivePrices, fetchBinancePrices, fetchCoinGeckoPrices, fetchLiveVol,
  fetchLiveSnapshot, COINGECKO_IDS, BINANCE_SYMBOLS,
} from "./priceFeeds";
import { Asset } from "./tradingHelper";

let passed = 0, failed = 0; const failures: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log("  ok   ", name); }
  catch (e: any) { failed++; failures.push(name); console.log("  FAIL ", name, "\n        ", String(e.message).split("\n")[0]); }
}

const A4: Asset[] = ["SOL", "ETH", "BTC", "BNB"];
const realFetch = globalThis.fetch;

(async () => {
  console.log("\n[1] Feed maps");
  await test("all four assets mapped in both sources", () => {
    for (const a of A4) {
      assert.ok(COINGECKO_IDS[a] && BINANCE_SYMBOLS[a], `${a} missing`);
      assert.match(COINGECKO_IDS[a], /^[a-z]+$/);
      assert.match(BINANCE_SYMBOLS[a], /USDT$/);
    }
  });

  console.log("\n[2] Binance source (mocked)");
  await test("parses all four prices from one request; URL asks for all symbols", async () => {
    const urls: string[] = [];
    (globalThis as any).fetch = async (u: string) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => A4.map((a) => ({ symbol: BINANCE_SYMBOLS[a], price: ({ SOL: "71.5", ETH: "1650.25", BTC: "59000.1", BNB: "560.7" } as any)[a] })) };
    };
    const p = await fetchBinancePrices(A4);
    assert.equal(urls.length, 1);
    for (const a of A4) assert.ok(urls[0].includes(BINANCE_SYMBOLS[a]));
    assert.equal(p.SOL, 71.5); assert.equal(p.ETH, 1650.25); assert.equal(p.BTC, 59000.1); assert.equal(p.BNB, 560.7);
  });
  await test("missing asset throws clearly", async () => {
    (globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => [{ symbol: "BTCUSDT", price: "59000" }] });
    await assert.rejects(() => fetchBinancePrices(["BTC", "SOL"]), /No Binance price for SOL/);
  });

  console.log("\n[3] CoinGecko source (mocked)");
  await test("parses USD prices and applies 60s staleness rule", async () => {
    (globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({
      solana: { usd: 71.2, last_updated_at: Math.floor(Date.now() / 1000) - 5 },
    }) });
    const p = await fetchCoinGeckoPrices(["SOL"]);
    assert.equal(p.SOL, 71.2);
    (globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({
      solana: { usd: 71.2, last_updated_at: Math.floor(Date.now() / 1000) - 120 },
    }) });
    await assert.rejects(() => fetchCoinGeckoPrices(["SOL"]), /stale/);
  });
  await test("HTTP error throws", async () => {
    (globalThis as any).fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    await assert.rejects(() => fetchCoinGeckoPrices(["SOL"]), /429/);
  });

  console.log("\n[4] Automatic fallback");
  await test("falls back to CoinGecko when Binance is down", async () => {
    let n = 0;
    (globalThis as any).fetch = async () => {
      n++;
      if (n === 1) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ solana: { usd: 70.9, last_updated_at: Math.floor(Date.now() / 1000) } }) };
    };
    const p = await fetchLivePrices(["SOL"], "binance");
    assert.equal(p.SOL, 70.9); assert.equal(n, 2);
  });
  await test("falls back to Binance when CoinGecko is down", async () => {
    let n = 0;
    (globalThis as any).fetch = async () => {
      n++;
      if (n === 1) return { ok: false, status: 429, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => [{ symbol: "SOLUSDT", price: "71.1" }] };
    };
    const p = await fetchLivePrices(["SOL"], "coingecko");
    assert.equal(p.SOL, 71.1); assert.equal(n, 2);
  });
  await test("both down throws one combined error", async () => {
    (globalThis as any).fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    await assert.rejects(() => fetchLivePrices(["SOL"]), /All free price sources failed/);
  });

  console.log("\n[5] Volatility from klines (mocked)");
  await test("one klines request → finite positive vol; 25 candles for 24h", async () => {
    const urls: string[] = [];
    (globalThis as any).fetch = async (u: string) => {
      urls.push(u);
      const rows = Array.from({ length: 25 }, (_, i) => [0, 0, 0, 0, String(100 * (1 + 0.01 * Math.sin(i))), 0]);
      return { ok: true, status: 200, json: async () => rows };
    };
    const v = await fetchLiveVol("BTC", 24);
    assert.equal(urls.length, 1);
    assert.ok(urls[0].includes("klines") && urls[0].includes("limit=25"));
    assert.ok(v > 0 && Number.isFinite(v));
  });

  globalThis.fetch = realFetch;

  console.log("\n[6] Live smoke test (only with LIVE=1)");
  if (process.env.LIVE === "1") {
    await test("live: fetch real prices for all four assets, no key", async () => {
      const p = await fetchLivePrices(A4);
      for (const a of A4) assert.ok(p[a] > 0 && Number.isFinite(p[a]), `${a}=${p[a]}`);
      console.log("        live prices:", A4.map((a) => `${a}=${p[a]}`).join(" "));
    });
    await test("live: 24h realized vol from one klines request", async () => {
      const v = await fetchLiveVol("BTC", 24);
      assert.ok(v > 0 && Number.isFinite(v));
      console.log("        BTC realized vol:", v.toFixed(4));
    });
  } else {
    console.log("  skip  (set LIVE=1 to run)");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log("Failed:", failures.join(" | ")); process.exitCode = 1; }
})();
