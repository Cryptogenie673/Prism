import { ASSETS } from "../src/assets.ts";
import { settlementVenues } from "../src/demoMarkets.ts";
import { fetchBoundaryPrices, fetchLivePrices, isPriceConnectionFailure, isPublishedBoundary } from "../src/priceFeeds.ts";

const RESPONSE_CACHE_LIMIT = 256;
const cache = new Map<string, { expires: number; data: Promise<unknown> }>();

function json(status: number, data: unknown, headers?: Record<string, string>) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json");
  responseHeaders.set("Cache-Control", "no-store");
  const body = JSON.stringify(data, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value);
  return new Response(body, { status, headers: responseHeaders });
}

export async function demoPrices(request: Request, mode: 'candles' | 'current'): Promise<Response> {
  if (request.method !== "GET") return json(405, { error: "Use GET for demo prices." }, { Allow: "GET" });
  const url = new URL(request.url);
  const source = url.searchParams.get("venue");
  const venue = settlementVenues.find(candidate => candidate === source);
  if (source !== null && !venue) return json(400, { error: "Unknown settlement venue." });

  const candles = mode === "candles";
  const boundary = Number(url.searchParams.get("at"));
  const now = Date.now();
  if (candles && !isPublishedBoundary(boundary, now)) {
    return json(400, { error: "Waiting for the previous UTC minute candle to close and publish." });
  }

  const key = JSON.stringify([mode, candles ? boundary : null, venue]);
  let cached = cache.get(key);
  if (!cached || cached.expires <= now) {
    const data = candles ? fetchBoundaryPrices(boundary, undefined, venue) : fetchLivePrices(ASSETS, undefined, venue);
    const entry = { expires: Number.POSITIVE_INFINITY, data };
    cached = entry;
    cache.set(key, entry);
    if (cache.size > RESPONSE_CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    void data.then(
      () => { entry.expires = Date.now() + (candles ? 86_400_000 : 8_000); },
      () => { entry.expires = Date.now() + 5_000; }
    );
  }
  try {
    return json(200, await cached.data);
  } catch (error) {
    // Never reflect upstream/third-party error text to the browser. Log detail server-side only.
    console.error("demo-prices: upstream price feed failed", error);
    return json(502, {
      error: isPriceConnectionFailure(error)
        ? "The server could not connect to the exchange price feed."
        : "The exchange price feed is unavailable.",
      browserFallback: isPriceConnectionFailure(error),
    });
  }
}
