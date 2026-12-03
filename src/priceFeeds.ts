// priceFeeds.ts — FREE live price sources, no API key required.
//
// Pyth's Hermes API now returns 401 without a paid Bearer key. These two
// sources are public and need no authentication:
//   * Binance  — ticker/price (live) and klines (hourly history for volatility)
//   * CoinGecko — simple/price, true USD, includes a freshness timestamp
//
// `fetchLivePrices` tries one source and falls back to the other, so a single
// outage or rate-limit does not blank the UI. The return shape is identical to
// `fetchPythPrices` (Record<Asset, number>), so it is a drop-in replacement.

import { DEFAULT_VOL, estimateVol } from "./tradingHelper";
import type { Asset } from "./tradingHelper";

export const COINGECKO_IDS: Record<Asset, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  BNB: "binancecoin",
};

export const BINANCE_SYMBOLS: Record<Asset, string> = {
  BTC: "BTCUSDT",
  ETH: "ETHUSDT",
  SOL: "SOLUSDT",
  BNB: "BNBUSDT",
};

const MAX_PRICE_AGE_SEC = 60; // same staleness rule the Pyth path used

type Source = "binance" | "coingecko";

/** Fetch prices from CoinGecko (one request for all assets, true USD). */
export async function fetchCoinGeckoPrices(assets: Asset[]): Promise<Record<Asset, number>> {
  const ids = assets.map((a) => COINGECKO_IDS[a]).join(",");
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_last_updated_at=true`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`CoinGecko failed (${res.status})`);
  const json = await res.json();
  const now = Date.now() / 1000;
  const out = {} as Record<Asset, number>;
  for (const asset of assets) {
    const row = json?.[COINGECKO_IDS[asset]];
    if (!row || typeof row.usd !== "number" || !(row.usd > 0)) throw new Error(`No CoinGecko price for ${asset}`);
    if (typeof row.last_updated_at === "number" && now - row.last_updated_at > MAX_PRICE_AGE_SEC) {
      throw new Error(`${asset} CoinGecko price is stale`);
    }
    out[asset] = row.usd;
  }
  return out;
}

/** Fetch prices from Binance (one request for all assets, USDT ≈ USD). */
export async function fetchBinancePrices(assets: Asset[]): Promise<Record<Asset, number>> {
  const symbols = assets.map((a) => `"${BINANCE_SYMBOLS[a]}"`).join(",");
  const url = `https://api.binance.com/api/v3/ticker/price?symbols=[${symbols}]`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance failed (${res.status})`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("Binance returned an unexpected response");
  const out = {} as Record<Asset, number>;
  for (const asset of assets) {
    const row = rows.find((r: any) => r?.symbol === BINANCE_SYMBOLS[asset]);
    const px = row ? Number(row.price) : NaN;
    if (!(px > 0) || !Number.isFinite(px)) throw new Error(`No Binance price for ${asset}`);
    out[asset] = px;
  }
  return out;
}

/**
 * Free drop-in replacement for `fetchPythPrices`.
 * Tries `prefer` first, then the other source. No API key, no 401.
 */
export async function fetchLivePrices(assets: Asset[], prefer: Source = "binance"): Promise<Record<Asset, number>> {
  if (!assets.length) return {} as Record<Asset, number>;
  const order: Source[] = prefer === "binance" ? ["binance", "coingecko"] : ["coingecko", "binance"];
  const errors: string[] = [];
  for (const src of order) {
    try {
      return src === "binance" ? await fetchBinancePrices(assets) : await fetchCoinGeckoPrices(assets);
    } catch (e: any) {
      errors.push(`${src}: ${e?.message ?? e}`);
    }
  }
  throw new Error(`All free price sources failed — ${errors.join(" | ")}`);
}

/**
 * Free replacement for `fetchRealizedVol`: ONE Binance klines request instead
 * of 25 separate historical requests. Returns annualized volatility.
 * Falls back to the asset's default vol if history cannot be fetched.
 */
export async function fetchLiveVol(asset: Asset, hours = 24): Promise<number> {
  const url = `https://api.binance.com/api/v3/klines?symbol=${BINANCE_SYMBOLS[asset]}&interval=1h&limit=${hours + 1}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Binance klines failed (${res.status})`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length < 3) throw new Error("Not enough klines history");
  // klines row: [openTime, open, high, low, close, volume, ...] — close is index 4.
  const closes = rows.map((k: any) => Number(k[4]));
  return estimateVol(closes, 3600);
}

/** Convenience: fetch prices and realized vol together, degrading gracefully. */
export async function fetchLiveSnapshot(assets: Asset[]): Promise<{
  prices: Record<Asset, number>;
  vols: Record<Asset, number>;
  errors: string[];
}> {
  const prices = await fetchLivePrices(assets);
  const vols = { ...DEFAULT_VOL } as Record<Asset, number>;
  const errors: string[] = [];
  await Promise.all(assets.map(async (a) => {
    try { vols[a] = await fetchLiveVol(a); }
    catch (e: any) { errors.push(`${a} vol: ${e?.message ?? e}`); }
  }));
  return { prices, vols, errors };
}
