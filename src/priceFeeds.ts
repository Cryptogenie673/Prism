// Market data for indicative quotes and exact Binance spot boundary candles.
import { ASSETS, type Asset } from "./assets.ts";
import { CANDLE_MS, type BoundaryPrices } from "./demoMarkets.ts";
import { parseAmount } from "./tradeAmounts.ts";
import { DEFAULT_VOL, estimateVol } from "./tradingHelper.ts";

const COINGECKO_IDS: Record<Asset, string> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", BNB: "binancecoin",
};
const BINANCE = "https://data-api.binance.vision/api/v3";
const BINANCE_MIRROR = "https://api.binance.com/api/v3";
const MAX_PRICE_AGE_MS = 60_000;
const CANDLE_PUBLICATION_MS = 2_000;
const priceUnit = { label: "spot price", decimals: 8, max: 2n ** 64n - 1n };

interface Observation { price: number; observedAt: number }
type Feed = { source: "Binance"; quote: "USDT" } | { source: "CoinGecko"; quote: "USD" };
export type LivePrices = Feed & { prices: Record<Asset, number>; observedAt: Record<Asset, number> };

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid price-feed response");
  }
  return value as Record<string, unknown>;
}

function positivePrice(value: unknown): number {
  const price = typeof value === "string" ? Number(value) : value;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    throw new Error("Missing or invalid price");
  }
  return price;
}

function observation(price: unknown, observedAt: unknown): Observation {
  const now = Date.now();
  if (typeof observedAt !== "number" || !Number.isFinite(observedAt)
      || observedAt < now - MAX_PRICE_AGE_MS || observedAt > now + 5_000) {
    throw new Error("Missing or stale observation time");
  }
  return { price: positivePrice(price), observedAt };
}

async function request(url: string, signal?: AbortSignal): Promise<unknown> {
  const deadline = AbortSignal.timeout(4_000);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function binancePrices(assets: readonly Asset[], signal?: AbortSignal) {
  return Promise.all(assets.map(async asset => {
    const payload = await request(`${BINANCE}/trades?symbol=${asset}USDT&limit=1`, signal);
    if (!Array.isArray(payload) || payload.length !== 1) throw new Error(`No Binance trade for ${asset}`);
    const row = record(payload[0] as unknown);
    return observation(row.price, row.time);
  }));
}

async function coinGeckoPrices(assets: readonly Asset[], signal?: AbortSignal) {
  const ids = assets.map(asset => COINGECKO_IDS[asset]).join(",");
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_last_updated_at=true`;
  const payload = record(await request(url, signal));
  return assets.map(asset => {
    const row = record(payload[COINGECKO_IDS[asset]]);
    const time = row.last_updated_at;
    return observation(row.usd, typeof time === "number" ? time * 1000 : time);
  });
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function fetchLivePrices(assets: readonly Asset[], signal?: AbortSignal): Promise<LivePrices> {
  let source: Feed = { source: "Binance", quote: "USDT" };
  let observations: Observation[];
  try {
    observations = await binancePrices(assets, signal);
  } catch (binanceError) {
    signal?.throwIfAborted();
    try {
      observations = await coinGeckoPrices(assets, signal);
      source = { source: "CoinGecko", quote: "USD" };
    } catch (coinGeckoError) {
      signal?.throwIfAborted();
      throw new Error(`Binance: ${errorMessage(binanceError)} · CoinGecko: ${errorMessage(coinGeckoError)}`, {
        cause: coinGeckoError,
      });
    }
  }
  const prices = {} as Record<Asset, number>;
  const observedAt = {} as Record<Asset, number>;
  assets.forEach((asset, index) => {
    prices[asset] = observations[index].price;
    observedAt[asset] = observations[index].observedAt;
  });
  return { ...source, prices, observedAt };
}

export async function fetchLiveVol(asset: Asset, hours = 24): Promise<number> {
  const rows = await request(`${BINANCE}/klines?symbol=${asset}USDT&interval=1h&limit=${hours + 1}`);
  if (!Array.isArray(rows) || rows.length < 3) throw new Error("Not enough klines history");
  const closes = rows.map((row: unknown) => {
    if (!Array.isArray(row)) throw new Error("Invalid candle");
    return positivePrice(row[4] as unknown);
  });
  return estimateVol(closes, 3600);
}

export async function fetchLiveSnapshot(assets: readonly Asset[]) {
  const snapshot = await fetchLivePrices(assets);
  const vols = { ...DEFAULT_VOL };
  const errors: string[] = [];
  await Promise.all(assets.map(async asset => {
    try { vols[asset] = await fetchLiveVol(asset); }
    catch (error) { errors.push(`${asset} vol: ${errorMessage(error)}`); }
  }));
  return { ...snapshot, vols, errors };
}

export function livePricesFresh(snapshot: LivePrices, now: number): boolean {
  return ASSETS.every(asset => snapshot.observedAt[asset] >= now - MAX_PRICE_AGE_MS
    && snapshot.observedAt[asset] <= now + 5_000);
}

async function boundaryFrom(host: string, boundary: number, signal?: AbortSignal): Promise<BoundaryPrices> {
  const start = boundary - CANDLE_MS;
  const entries = await Promise.all(ASSETS.map(async asset => {
    const rows = await request(
      `${host}/klines?symbol=${asset}USDT&interval=1m&startTime=${start}&endTime=${boundary - 1}&limit=1`,
      signal
    );
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error(`Missing boundary candle for ${asset}`);
    const row: unknown = rows[0];
    if (!Array.isArray(row) || row[0] !== start || row[6] !== boundary - 1 || typeof row[4] !== "string"
        || typeof row[8] !== "number" || !Number.isSafeInteger(row[8]) || row[8] <= 0) {
      throw new Error(`Invalid boundary candle for ${asset}`);
    }
    const price = parseAmount(row[4], priceUnit);
    if (price <= 0n) throw new Error(`Invalid settlement price for ${asset}`);
    return [asset, price] as const;
  }));
  return { boundary, venue: "Binance spot", quote: "USDT", prices: Object.fromEntries(entries) as Record<Asset, bigint> };
}

export async function fetchBoundaryPrices(boundary: number, signal?: AbortSignal): Promise<BoundaryPrices> {
  if (!Number.isSafeInteger(boundary) || boundary < CANDLE_MS || boundary % CANDLE_MS !== 0 || boundary + CANDLE_PUBLICATION_MS > Date.now()) {
    throw new Error("A complete UTC minute boundary is required.");
  }
  try {
    return await boundaryFrom(BINANCE, boundary, signal);
  } catch {
    signal?.throwIfAborted();
    return boundaryFrom(BINANCE_MIRROR, boundary, signal);
  }
}
