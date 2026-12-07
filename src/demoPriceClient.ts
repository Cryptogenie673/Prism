import { ASSETS, type Asset } from "./assets.ts";
import { atBoundary, venueRules, type BoundaryPrices, type SettlementVenue } from "./demoMarkets.ts";
import { fetchBoundaryPrices, fetchLivePrices, livePricesFresh, type LivePrices } from "./priceFeeds.ts";

class AdapterUnavailable extends Error {}

async function adapterPrices(path: string, signal: AbortSignal): Promise<unknown> {
  const deadline = AbortSignal.timeout(26_000);
  let response: Response;
  try {
    response = await fetch(path, { signal: AbortSignal.any([signal, deadline]) });
  } catch (error) {
    signal.throwIfAborted();
    throw new AdapterUnavailable("The price server did not respond.", { cause: error });
  }
  if (response.status === 404 || !response.headers.get("content-type")?.includes("application/json")) {
    // Static hosting and standalone Vite previews may have no API handler.
    throw new AdapterUnavailable("The price API is unavailable on this host.");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted) throw new AdapterUnavailable("The price server response timed out.", { cause: error });
    throw new Error("The price server returned invalid JSON.", { cause: error });
  }
  if (!response.ok) {
    const issue = payload as { error?: unknown; browserFallback?: unknown } | null;
    const message = typeof issue?.error === "string" ? issue.error : "The price server rejected this request.";
    if (response.status === 502 && issue?.browserFallback === true) throw new AdapterUnavailable(message);
    throw new Error(message);
  }
  return payload;
}

async function viaAdapter<T>(
  path: string, signal: AbortSignal, decode: (payload: unknown) => T, direct: () => Promise<T>
): Promise<T> {
  try {
    return decode(await adapterPrices(path, signal));
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof AdapterUnavailable)) throw error;
    try {
      return await direct();
    } catch (browserError) {
      signal.throwIfAborted();
      const browserMessage = browserError instanceof Error ? browserError.message : String(browserError);
      throw new Error(`Price server: ${error.message} · Browser: ${browserMessage}`, { cause: browserError });
    }
  }
}

export async function fetchDemoBoundary(boundary: number, signal: AbortSignal, venue?: SettlementVenue) {
  const query = new URLSearchParams({ at: String(boundary), ...(venue ? { venue } : {}) });
  return viaAdapter(`/api/demo-candles?${query}`, signal, payload => {
    const raw = (payload as { prices?: Record<Asset, unknown> } | null)?.prices;
    const prices = Object.fromEntries(ASSETS.map(asset => {
      const value = raw?.[asset];
      if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error("Invalid price API response.");
      return [asset, BigInt(value)];
    })) as Record<Asset, bigint>;
    const snapshot = { ...(payload as Omit<BoundaryPrices, "prices">), prices };
    if (!atBoundary(snapshot, boundary) || (venue && snapshot.venue !== venue)) throw new Error("Invalid candle evidence.");
    return snapshot;
  }, () => fetchBoundaryPrices(boundary, signal, venue));
}

export async function fetchDemoLive(signal: AbortSignal, venue?: SettlementVenue) {
  const query = new URLSearchParams(venue ? { venue } : {});
  return viaAdapter(`/api/demo-current-prices?${query}`, signal, payload => {
    const snapshot = payload as LivePrices | null;
    const requested = venue ?? "Binance spot";
    const consistent = snapshot?.source === "CoinGecko" ? snapshot.quote === "USD"
      : snapshot?.source && snapshot.quote === venueRules[requested].quote && `${snapshot.source} spot` === requested;
    if (!consistent || !snapshot?.observedAt || !snapshot.prices || !livePricesFresh(snapshot, Date.now())
      || !ASSETS.every(asset => Number.isFinite(snapshot.prices[asset]) && snapshot.prices[asset] > 0)) {
      throw new Error("The current price snapshot is invalid or stale.");
    }
    return snapshot;
  }, () => fetchLivePrices(ASSETS, signal, venue));
}
