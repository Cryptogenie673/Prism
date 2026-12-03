import { ASSETS, type Asset } from "./assets.ts";
import { atBoundary, type BoundaryPrices, type SettlementVenue } from "./demoMarkets.ts";
import { fetchBoundaryPrices, fetchLivePrices, livePricesFresh, type LivePrices } from "./priceFeeds.ts";

async function localPrices(path: string, signal: AbortSignal): Promise<unknown> {
  if (!import.meta.env.DEV) return undefined;
  const response = await fetch(path, { signal });
  // A static preview or another local Vite configuration may omit this middleware.
  if (!response.headers.get("content-type")?.includes("application/json")) return undefined;
  const payload: unknown = await response.json();
  if (!response.ok) {
    const error = (payload as { error?: unknown } | null)?.error;
    throw new Error(typeof error === "string" ? error : "Local price adapter failed.");
  }
  return payload;
}

export async function fetchDemoBoundary(boundary: number, signal: AbortSignal, venue?: SettlementVenue) {
  const query = new URLSearchParams({ at: String(boundary), ...(venue ? { venue } : {}) });
  const payload = await localPrices(`/api/demo-candles?${query}`, signal);
  if (payload === undefined) return fetchBoundaryPrices(boundary, signal, venue);
  const raw = (payload as { prices?: Record<Asset, unknown> } | null)?.prices;
  const prices = Object.fromEntries(ASSETS.map(asset => {
    const value = raw?.[asset];
    if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error("Invalid local price response.");
    return [asset, BigInt(value)];
  })) as Record<Asset, bigint>;
  const snapshot = { ...(payload as Omit<BoundaryPrices, "prices">), prices };
  if (!atBoundary(snapshot, boundary) || (venue && snapshot.venue !== venue)) throw new Error("Invalid local candle evidence.");
  return snapshot;
}

export async function fetchDemoLive(signal: AbortSignal, venue?: SettlementVenue) {
  const query = new URLSearchParams(venue ? { venue } : {});
  try {
    const payload = await localPrices(`/api/demo-current-prices?${query}`, signal);
    if (payload !== undefined) {
      const snapshot = payload as LivePrices;
      if (livePricesFresh(snapshot, Date.now()) &&
        ASSETS.every(asset => Number.isFinite(snapshot.prices[asset]) && snapshot.prices[asset] > 0)) return snapshot;
    }
  } catch {
    signal.throwIfAborted();
  }
  return fetchLivePrices(ASSETS, signal, venue);
}
