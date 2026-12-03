import type { Plugin } from "vite";
import { ASSETS } from "../src/assets.ts";
import { settlementVenues } from "../src/demoMarkets.ts";
import { fetchBoundaryPrices, fetchLivePrices, isPublishedBoundary } from "../src/priceFeeds.ts";

const RESPONSE_CACHE_LIMIT = 256;

export function demoPriceAdapter(): Plugin {
  const responses = new Map<string, { expires: number; data: Promise<unknown> }>();
  return {
    name: "demo-price-adapter",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const candles = url.pathname === "/api/demo-candles";
        if (!candles && url.pathname !== "/api/demo-current-prices") {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        const send = (status: number, data: unknown) => {
          res.statusCode = status;
          res.end(JSON.stringify(data, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value));
        };
        if (req.method !== "GET") {
          res.setHeader("Allow", "GET");
          send(405, { error: "Use GET for demo prices." });
          return;
        }
        const source = url.searchParams.get("venue");
        const venue = settlementVenues.find(candidate => candidate === source);
        if (source !== null && !venue) {
          send(400, { error: "Unknown settlement venue." });
          return;
        }
        const boundary = Number(url.searchParams.get("at"));
        const now = Date.now();
        if (candles && !isPublishedBoundary(boundary, now)) {
          send(400, { error: "Waiting for the previous UTC minute candle to close and publish." });
          return;
        }

        const key = JSON.stringify([candles, candles ? boundary : null, venue]);
        let cached = responses.get(key);
        if (!cached || cached.expires <= now) {
          const data = candles ? fetchBoundaryPrices(boundary, undefined, venue) : fetchLivePrices(ASSETS, undefined, venue);
          cached = { expires: now + 15_000, data };
          responses.set(key, cached);
          if (responses.size > RESPONSE_CACHE_LIMIT) {
            const oldest = responses.keys().next().value;
            if (oldest !== undefined) responses.delete(oldest);
          }
          const entry = cached;
          void data.then(
            () => { entry.expires = Date.now() + (candles ? 86_400_000 : 8_000); },
            () => { entry.expires = Date.now() + 5_000; }
          );
        }
        try {
          const data = await cached.data;
          send(200, data);
        } catch (error) {
          send(502, { error: error instanceof Error ? error.message : "The exchange price feed is unavailable." });
        }
      });
    },
  };
}
