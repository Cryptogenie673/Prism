// Market data for indicative quotes and exact Binance spot boundary candles.
import { ASSETS, type Asset } from "./assets.ts";
import { CANDLE_MS, settlementVenues, venueRules, type BoundaryPrices, type SettlementVenue } from "./demoMarkets.ts";
import { parseAmount } from "./tradeAmounts.ts";
import { DEFAULT_VOL, estimateVol } from "./tradingHelper.ts";

const COINGECKO_IDS: Record<Asset, string> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", BNB: "binancecoin",
};
const BINANCE = "https://data-api.binance.vision/api/v3";
const BINANCE_US = "https://api.binance.us/api/v3";
const candleHosts: Record<SettlementVenue, readonly string[]> = {
  "Binance spot": [BINANCE, "https://api.binance.com/api/v3"],
  "Binance.US spot": [BINANCE_US],
};
const cooldowns = new Map<string, { until: number; message: string }>();
const SERVER_REQUEST_MS = 8_000;
const BROWSER_REQUEST_MS = 6_000;
const MAX_PRICE_AGE_MS = 60_000;
const CANDLE_PUBLICATION_MS = 2_000;
const priceUnit = { label: "spot price", decimals: 8, max: 2n ** 64n - 1n };

interface Observation { price: number; observedAt: number }
type Feed = { source: "Binance" | "Binance.US"; quote: "USDT" } | { source: "CoinGecko"; quote: "USD" };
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

class PriceConnectionError extends Error {}

export function isPriceConnectionFailure(error: unknown): boolean {
  if (error instanceof PriceConnectionError) return true;
  if (error instanceof AggregateError) return error.errors.length > 0 && error.errors.every(isPriceConnectionFailure);
  return error instanceof Error && error.cause !== undefined && isPriceConnectionFailure(error.cause);
}

function proxyRejection(error: unknown) {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth++) {
    const status = current.message.match(/Proxy response \((\d{3})\)/)?.[1];
    if (status) return status;
  }
  return undefined;
}

async function request(url: string, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted();
  const origin = new URL(url).origin;
  const cooldown = cooldowns.get(origin);
  if (cooldown && cooldown.until > Date.now()) throw new Error(cooldown.message);
  const deadline = AbortSignal.timeout("window" in globalThis ? BROWSER_REQUEST_MS : SERVER_REQUEST_MS);
  let res: Response;
  try {
    res = await fetch(url, { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  } catch (error) {
    signal?.throwIfAborted();
    const proxyStatus = proxyRejection(error);
    const message = deadline.aborted ? "request timed out"
      : proxyStatus ? `network proxy refused the HTTPS tunnel (HTTP ${proxyStatus})`
      : "window" in globalThis ? "browser could not read the exchange response (network, CORS, or regional access)"
      : "server could not connect to the exchange (check network or proxy)";
    throw new PriceConnectionError(message, { cause: error });
  }
  if (res.status === 429 || res.status === 418) {
    const retry = res.headers.get("Retry-After");
    const retryAt = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry ?? "");
    const message = `rate limited (HTTP ${res.status}); waiting before retrying`;
    cooldowns.set(origin, { until: Math.max(Date.now() + 1_000, Number.isFinite(retryAt) ? retryAt : Date.now() + 60_000), message });
    throw new Error(message);
  }
  if (res.status === 451) throw new Error("regional restriction (HTTP 451)");
  if (res.status === 403) throw new Error("access denied (HTTP 403)");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  try {
    return await res.json();
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new PriceConnectionError("exchange response timed out", { cause: error });
    throw new Error("exchange returned invalid JSON", { cause: error });
  }
}

async function binancePrices(assets: readonly Asset[], base: string, signal?: AbortSignal) {
  return Promise.all(assets.map(async asset => {
    const payload = await request(`${base}/trades?symbol=${asset}USDT&limit=1`, signal);
    if (!Array.isArray(payload) || payload.length !== 1) throw new Error(`No trade for ${asset}`);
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

export async function fetchLivePrices(
  assets: readonly Asset[], signal?: AbortSignal, venue: SettlementVenue = "Binance spot"
): Promise<LivePrices> {
  const us = venue === "Binance.US spot";
  const exchange = us ? "Binance.US" : "Binance";
  let source: Feed = { source: exchange, quote: "USDT" };
  let observations: Observation[];
  try {
    observations = await binancePrices(assets, us ? BINANCE_US : BINANCE, signal);
  } catch (binanceError) {
    signal?.throwIfAborted();
    try {
      observations = await coinGeckoPrices(assets, signal);
      source = { source: "CoinGecko", quote: "USD" };
    } catch (coinGeckoError) {
      signal?.throwIfAborted();
      throw new AggregateError(
        [binanceError, coinGeckoError],
        `${exchange}: ${errorMessage(binanceError)} · CoinGecko: ${errorMessage(coinGeckoError)}`,
        { cause: coinGeckoError }
      );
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

function tradedClose(row: unknown, start: number, boundary: number) {
  if (!Array.isArray(row) || typeof row[0] !== "number" || !Number.isSafeInteger(row[0])
    || row[0] < start || row[0] % CANDLE_MS !== 0 || row[6] !== row[0] + CANDLE_MS - 1
    || row[6] >= boundary || typeof row[4] !== "string"
    || typeof row[8] !== "number" || !Number.isSafeInteger(row[8]) || row[8] <= 0) return null;
  const price = parseAmount(row[4], priceUnit);
  return price > 0n ? { price, closeAt: row[6] } : null;
}

async function boundaryFrom(venue: SettlementVenue, host: string, boundary: number, signal?: AbortSignal): Promise<BoundaryPrices> {
  const { method, minutes } = venueRules[venue];
  const start = boundary - minutes * CANDLE_MS;
  const entries = await Promise.all(ASSETS.map(async asset => {
    try {
      const rows = await request(
        `${host}/klines?symbol=${asset}USDT&interval=1m&startTime=${start}&endTime=${boundary - 1}&limit=${minutes}`,
        signal
      );
      if (!Array.isArray(rows) || rows.length > minutes) throw new Error("invalid candle response");
      const closes = rows.map(row => tradedClose(row, start, boundary)).filter(entry => entry !== null);
      const latest = closes.sort((a, b) => b.closeAt - a.closeAt)[0];
      if (!latest) throw new Error("no valid traded candle at the required boundary");
      return [asset, latest] as const;
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(`${asset}/USDT ${errorMessage(error)}`, { cause: error });
    }
  }));
  return {
    boundary, venue, quote: "USDT", method,
    prices: Object.fromEntries(entries.map(([asset, row]) => [asset, row.price])) as Record<Asset, bigint>,
    observedAt: Object.fromEntries(entries.map(([asset, row]) => [asset, row.closeAt])) as Record<Asset, number>,
  };
}

export function isPublishedBoundary(boundary: number, now = Date.now()) {
  return Number.isSafeInteger(boundary) && boundary >= CANDLE_MS
    && boundary % CANDLE_MS === 0 && boundary + CANDLE_PUBLICATION_MS <= now;
}

export async function fetchBoundaryPrices(
  boundary: number, signal?: AbortSignal, venue?: SettlementVenue
): Promise<BoundaryPrices> {
  if (!isPublishedBoundary(boundary)) throw new Error("Waiting for the previous UTC minute candle to close and publish.");
  const errors: Error[] = [];
  for (const source of venue ? [venue] : settlementVenues) {
    for (const host of candleHosts[source]) {
      try {
        return await boundaryFrom(source, host, boundary, signal);
      } catch (error) {
        signal?.throwIfAborted();
        errors.push(new Error(`${source} (${new URL(host).hostname}): ${errorMessage(error)}`, { cause: error }));
      }
    }
  }
  throw new AggregateError(errors, errors.map(error => error.message).join(" · "));
}
