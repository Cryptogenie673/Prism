import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import TradingHelper from "../TradingHelper";
import FuzzyHelper from "../FuzzyHelper";
import { Asset } from "../tradingHelper";
import { fetchLivePrices } from "../priceFeeds";

// Demo market config. `endTs` 30 days out from page load so the market is live.
const DAY = 86400;
const endTs = Math.floor(Date.now() / 1000) + 30 * DAY;

const ASSETS: Asset[] = ["SOL", "ETH", "BTC", "BNB"];
const START = { SOL: 140, ETH: 3500, BTC: 100000, BNB: 900 } as Record<Asset, number>;

type Tab = "level" | "h2h" | "fuzzy";

function App() {
  const [tab, setTab] = useState<Tab>("fuzzy");
  const [live, setLive] = useState<Record<Asset, number> | null>(null);
  const [feedErr, setFeedErr] = useState<string | null>(null);

  // Fetch free live prices once for the demo (no API key needed).
  React.useEffect(() => {
    let alive = true;
    fetchLivePrices(ASSETS)
      .then((p) => alive && setLive(p))
      .catch((e: any) => alive && setFeedErr(e?.message ?? "Could not load prices"));
    return () => { alive = false; };
  }, []);

  const prices = live ?? START; // fall back to demo prices if the feed is blocked
  const tabs: { id: Tab; label: string }[] = [
    { id: "level", label: "Price level" },
    { id: "h2h", label: "Head-to-head" },
    { id: "fuzzy", label: "Fuzzy basket" },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800">
        <div className="mx-auto max-w-5xl px-4 py-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Fuzzy Markets <span className="text-zinc-500">· Trading Helper</span></h1>
              <p className="mt-1 text-sm text-zinc-400">
                Read-only trading analysis for Solana prediction markets — never sends a transaction.
              </p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs ${feedErr ? "bg-rose-950 text-rose-300" : live ? "bg-emerald-950 text-emerald-300" : "bg-zinc-800 text-zinc-300"}`}>
              {feedErr ? "Feed error" : live ? "Live · free feed" : "Loading prices…"}
            </span>
          </div>
          <div className="mt-4 flex gap-2">
            {tabs.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`rounded-lg px-4 py-2 text-sm transition ${tab === t.id ? "tab-active" : "tab-idle"}`}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8">
        {tab === "level" && (
          <div className="flex justify-center">
            <TradingHelper
              market={{ kind: "level", asset: "BTC", strike: 100000, endTs }}
              yesPrice={0.42}
              defaultSide="YES"
            />
          </div>
        )}
        {tab === "h2h" && (
          <div className="flex justify-center">
            <TradingHelper
              market={{ kind: "h2h", a: "SOL", b: "ETH", startA: 140, startB: 3500, endTs }}
              yesPrice={0.55}
              defaultSide="YES"
            />
          </div>
        )}
        {tab === "fuzzy" && (
          <div className="flex justify-center">
            <FuzzyHelper
              assets={ASSETS}
              startPrices={START}
              q={[0, 0, 0, 0]}
              b={100}
              endTs={endTs}
            />
          </div>
        )}

        <section className="mx-auto mt-10 max-w-3xl rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 text-sm text-zinc-400">
          <h2 className="mb-2 font-semibold text-zinc-200">About this demo</h2>
          <p>
            Live prices come free from Binance (with CoinGecko fallback) — no API key. Fair odds use a
            Black-Scholes digital option for price-level markets, a log-ratio option for head-to-head,
            and a 20,000-path correlated Monte Carlo plus LMSR math for fuzzy baskets. The helper is
            strictly read-only. Odds assume constant volatility and one shared correlation — a guide, not a guarantee.
          </p>
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
