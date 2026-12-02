"use client";
// FuzzyHelper.tsx: Trading Helper panel for Fuzzy Markets (confidence-weighted baskets).
//
// Usage:
//   <FuzzyHelper
//     assets={["SOL","ETH","BTC","BNB"]}
//     startPrices={{ SOL: 140, ETH: 3500, BTC: 100000, BNB: 900 }}  // saved when the market opened
//     q={[0,0,0,0]} b={100}                                         // LMSR state from your program
//     endTs={1767225600}
//   />
// Read-only: it never sends a transaction.
 
import { useEffect, useMemo, useState } from "react";
import { Asset, DEFAULT_CORR, DEFAULT_VOL } from "./tradingHelper";
import { fetchLivePrices } from "./priceFeeds";
import { runFuzzy } from "./fuzzy";
 
const usd = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => (n * 100).toFixed(0) + "%";
const tone = (n: number) => (n > 0.005 ? "text-emerald-400" : n < -0.005 ? "text-rose-400" : "text-zinc-300");
 
export default function FuzzyHelper({
  assets, startPrices, q, b, endTs, defaultWeights,
}: {
  assets: Asset[]; startPrices: Record<Asset, number>; q: number[]; b: number; endTs: number; defaultWeights?: number[];
}) {
  // Slider values are percentages (0–100); runFuzzy converts to 0–1 below.
  const [weights, setWeights] = useState<number[]>(defaultWeights ?? assets.map((_, i) => (i === 0 ? 100 : 30)));
  const [stake, setStake] = useState(50);
  const [vols, setVols] = useState(DEFAULT_VOL);
  const [corr, setCorr] = useState(DEFAULT_CORR);
  const [prices, setPrices] = useState<Record<Asset, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
 
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try { const p = await fetchLivePrices(assets); if (alive) { setPrices(p as Record<Asset, number>); setError(null); } }
      catch (e: any) { if (alive) setError(e.message ?? "Could not load prices"); }
    };
    load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [assets.join(",")]);
 
  // Fixed seed: numbers stay steady while the user drags sliders.
  const out = useMemo(
    () => (prices ? runFuzzy({ assets, startPrices, prices, vols, corr, endTs, q, b, weights: weights.map((w) => w / 100), stakeUsd: stake }) : null),
    [prices, assets.join(","), vols, corr, endTs, q.join(","), b, weights, stake]
  );
 
  const setW = (i: number, v: number) => setWeights(weights.map((w, j) => (j === i ? v : w)));
  const change = (a: Asset) => (prices ? (prices[a] / startPrices[a] - 1) * 100 : 0);
 
  return (
    <section className="w-full max-w-md rounded-2xl bg-zinc-900 p-4 text-zinc-100 shadow-xl">
      <header className="mb-3 flex items-center justify-between">
        <h3 className="text-lg font-semibold">Trading Helper · Fuzzy</h3>
        <span className="text-xs text-zinc-500">{prices ? "Live · free feed" : "Loading prices…"}</span>
      </header>
 
      <div className="mb-3 flex gap-2 text-xs">
        <button onClick={() => setWeights(assets.map((_, i) => (i === 0 ? 100 : 0)))} className="rounded-lg bg-zinc-800 px-3 py-1.5">All-in on first</button>
        <button onClick={() => setWeights(assets.map(() => 50))} className="rounded-lg bg-zinc-800 px-3 py-1.5">Spread evenly</button>
        <label className="ml-auto flex items-center rounded-lg bg-zinc-800 px-3">
          <span className="mr-1 text-zinc-400">$</span>
          <input type="number" min={1} value={stake} onChange={(e) => setStake(Math.max(0, Number(e.target.value)))} className="w-16 bg-transparent py-1.5 outline-none" aria-label="Amount in USDC" />
        </label>
      </div>
 
      {error && <p className="mb-3 rounded-lg bg-rose-950 p-2 text-sm text-rose-300">{error}. Retrying…</p>}
 
      {/* One row per outcome */}
      <div className="mb-4 space-y-3">
        {assets.map((a, i) => (
          <div key={a} className="rounded-xl bg-zinc-800 p-3">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">{a} <span className={`text-xs ${tone(change(a))}`}>{prices ? `${change(a) >= 0 ? "+" : ""}${change(a).toFixed(1)}%` : ""}</span></span>
              <span className="text-sm">{weights[i]}% confidence</span>
            </div>
            <input type="range" min={0} max={100} step={5} value={weights[i]} onChange={(e) => setW(i, Number(e.target.value))} className="my-2 w-full accent-emerald-400" aria-label={`${a} confidence`} />
            {out && (
              <div className="flex justify-between text-xs text-zinc-400">
                <span>Market {pct(out.marketProbs[i])} · Ours {pct(out.fairProbs[i])}</span>
                <span className={tone(out.profits[i])}>If {a} wins: {usd(out.profits[i])}</span>
              </div>
            )}
          </div>
        ))}
      </div>
 
      {out && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center text-sm">
            <Stat label="Worst case" value={usd(-out.maxLoss)} t="text-rose-400" />
            <Stat label="Best case" value={usd(out.maxWin)} t="text-emerald-400" />
            <Stat label="Expected" value={usd(out.expectedValue)} t={tone(out.expectedValue)} />
          </div>
 
          <div className="mb-3 rounded-xl bg-zinc-800 p-3 text-sm">
            <p className="text-zinc-400">Compared with going all-in on {assets[out.singlePick.index]}</p>
            <div className="mt-1 flex justify-between"><span>Chance of profit</span><span>{pct(out.probProfit)} vs {pct(out.singlePick.probProfit)}</span></div>
            <div className="flex justify-between"><span>Worst case</span><span>{usd(-out.maxLoss)} vs {usd(-out.singlePick.maxLoss)}</span></div>
            <div className="flex justify-between"><span>Expected profit</span><span>{usd(out.expectedValue)} vs {usd(out.singlePick.expectedValue)}</span></div>
          </div>
 
          <details className="text-sm">
            <summary className="cursor-pointer text-zinc-400">Adjust assumptions</summary>
            <div className="mt-2 space-y-2">
              {assets.map((a) => (
                <label key={a} className="flex items-center justify-between">
                  <span>{a} volatility (yearly %)</span>
                  <input type="number" step={5} min={5} max={300} value={Math.round(vols[a] * 100)} onChange={(e) => setVols({ ...vols, [a]: Math.max(0.05, Number(e.target.value) / 100) })} className="w-20 rounded bg-zinc-800 px-2 py-1 text-right" />
                </label>
              ))}
              <label className="flex items-center justify-between">
                <span>How closely coins move together</span>
                <input type="number" step={0.05} min={-0.3} max={0.97} value={corr} onChange={(e) => setCorr(Number(e.target.value))} className="w-20 rounded bg-zinc-800 px-2 py-1 text-right" />
              </label>
            </div>
          </details>
 
          <ul className="mt-3 space-y-1 text-xs text-zinc-500">
            {out.warnings.map((w) => <li key={w}>{w}</li>)}
            <li>Your trade moves the market price. The estimates above already include that cost.</li>
          </ul>
        </>
      )}
    </section>
  );
}
 
function Stat({ label, value, t }: { label: string; value: string; t: string }) {
  return <div className="rounded-xl bg-zinc-800 p-2"><p className="text-xs text-zinc-400">{label}</p><p className={`font-semibold ${t}`}>{value}</p></div>;
}
