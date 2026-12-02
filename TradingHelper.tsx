"use client";
// TradingHelper.tsx: drop this into your Next.js app (Tailwind assumed).
//
// Usage:
//   <TradingHelper market={market} yesPrice={0.62} defaultSide="YES" />
// `yesPrice` comes from your market (0..1). The helper never sends transactions;
// it only reads prices and shows numbers, so it can't break your on-chain flow.
 
import { useEffect, useMemo, useState } from "react";
import {
  Asset, DEFAULT_CORR, DEFAULT_VOL, Market, Side, runHelper,
} from "./tradingHelper";
import { fetchLivePrices } from "./priceFeeds";
 
const usd = (n: number, d = 2) =>
  (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (n: number) => (n * 100).toFixed(1) + "%";
 
function assetsOf(m: Market): Asset[] {
  return m.kind === "level" ? [m.asset] : [m.a, m.b];
}
 
export default function TradingHelper({
  market, yesPrice, defaultSide = "YES",
}: { market: Market; yesPrice: number; defaultSide?: Side }) {
  const [side, setSide] = useState<Side>(defaultSide);
  const [stake, setStake] = useState(100);
  const [vols, setVols] = useState(DEFAULT_VOL);
  const [corr, setCorr] = useState(DEFAULT_CORR);
  const [prices, setPrices] = useState<Partial<Record<Asset, number>>>({});
  const [error, setError] = useState<string | null>(null);
 
  // Poll free live prices every 5 seconds (Binance, with CoinGecko fallback)
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const p = await fetchLivePrices(assetsOf(market));
        if (alive) { setPrices(p); setError(null); }
      } catch (e: any) {
        if (alive) setError(e.message ?? "Could not load prices");
      }
    };
    load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [market]);
 
  const ready = assetsOf(market).every((a) => prices[a] != null);
  const out = useMemo(
    () => (ready ? runHelper({ market, side, yesPrice, stakeUsd: stake, prices, vols, corr }) : null),
    [ready, market, side, yesPrice, stake, prices, vols, corr]
  );
 
  const verdictText = out && (
    out.verdict === "fair"
      ? "Fairly priced"
      : out.verdict === "underpriced"
      ? `Cheap: worth about ${pct(out.edge)} more than you pay`
      : `Expensive: you pay about ${pct(-out.edge)} more than it's worth`
  );
  const verdictColor = out?.verdict === "underpriced" ? "text-emerald-400" : out?.verdict === "overpriced" ? "text-rose-400" : "text-zinc-300";
 
  return (
    <section className="w-full max-w-md rounded-2xl bg-zinc-900 p-4 text-zinc-100 shadow-xl">
      <header className="mb-3 flex items-center justify-between">
        <h3 className="text-lg font-semibold">Trading Helper</h3>
        <span className="text-xs text-zinc-500">{ready ? "Live · free feed" : "Loading prices…"}</span>
      </header>
 
      {/* Inputs */}
      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="flex rounded-xl bg-zinc-800 p-1">
          {(["YES", "NO"] as Side[]).map((s) => (
            <button
              key={s}
              onClick={() => setSide(s)}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold ${side === s ? (s === "YES" ? "bg-emerald-500 text-black" : "bg-rose-500 text-black") : "text-zinc-400"}`}
            >
              {s}
            </button>
          ))}
        </div>
        <label className="flex items-center rounded-xl bg-zinc-800 px-3 text-sm">
          <span className="mr-1 text-zinc-400">$</span>
          <input
            type="number" min={1} value={stake}
            onChange={(e) => setStake(Math.max(0, Number(e.target.value)))}
            className="w-full bg-transparent py-2 outline-none" aria-label="Amount in USDC"
          />
        </label>
      </div>
 
      {error && <p className="mb-3 rounded-lg bg-rose-950 p-2 text-sm text-rose-300">{error}. Retrying…</p>}
 
      {out && (
        <>
          {/* 1. Is the price fair? */}
          <div className="mb-4 rounded-xl bg-zinc-800 p-3">
            <p className="text-sm text-zinc-400">Is this price fair?</p>
            <p className={`text-base font-semibold ${verdictColor}`}>{verdictText}</p>
            <div className="mt-2 flex justify-between text-sm">
              <span>Market says YES = {pct(out.marketYes)}</span>
              <span>Our estimate = {pct(out.fairYes)}</span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              {market.kind === "level"
                ? `${market.asset} is ${usd(out.refNow, 0)} now. Needs to be above ${usd(out.refStrike, 0)}.`
                : `${market.a}/${market.b} ratio is ${out.refNow.toFixed(4)}. ${market.a} wins if it ends above ${out.refStrike.toFixed(4)}.`}
            </p>
          </div>
 
          {/* 2. Your trade */}
          <div className="mb-4 grid grid-cols-3 gap-2 text-center text-sm">
            <Stat label="Max loss" value={usd(-out.maxLoss)} tone="text-rose-400" />
            <Stat label="Max win" value={usd(out.maxWin)} tone="text-emerald-400" />
            <Stat label="Expected" value={usd(out.expectedValue)} tone={out.expectedValue >= 0 ? "text-emerald-400" : "text-rose-400"} />
          </div>
 
          {/* 3. Hedge */}
          <div className="mb-4 rounded-xl bg-zinc-800 p-3">
            <p className="text-sm text-zinc-400">To cancel out your risk, on the side:</p>
            <ul className="mt-1 space-y-1">
              {out.hedge.legs.map((l) => (
                <li key={l.asset} className="flex justify-between text-base font-semibold">
                  <span className={l.direction === "SHORT" ? "text-rose-400" : "text-emerald-400"}>
                    {l.direction} {l.asset}
                  </span>
                  <span>{usd(l.notionalUsd, 0)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-zinc-500">Open this on a perp exchange. It needs re-checking as time passes.</p>
          </div>
 
          {/* 4. Payoff chart */}
          <PayoffChart data={out.chart} />
 
          {/* Advanced */}
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-zinc-400">Adjust assumptions</summary>
            <div className="mt-2 space-y-2">
              {assetsOf(market).map((a) => (
                <label key={a} className="flex items-center justify-between">
                  <span>{a} volatility (yearly)</span>
                  <input
                    type="number" step={5} min={5} max={300}
                    value={Math.round(vols[a] * 100)}
                    onChange={(e) => setVols({ ...vols, [a]: Math.max(0.05, Number(e.target.value) / 100) })}
                    className="w-20 rounded bg-zinc-800 px-2 py-1 text-right"
                  />
                </label>
              ))}
              {market.kind === "h2h" && (
                <label className="flex items-center justify-between">
                  <span>How closely they move together</span>
                  <input
                    type="number" step={0.05} min={-0.9} max={0.99} value={corr}
                    onChange={(e) => setCorr(Number(e.target.value))}
                    className="w-20 rounded bg-zinc-800 px-2 py-1 text-right"
                  />
                </label>
              )}
            </div>
          </details>
 
          <ul className="mt-3 space-y-1 text-xs text-zinc-500">
            {out.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}
 
function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-xl bg-zinc-800 p-2">
      <p className="text-xs text-zinc-400">{label}</p>
      <p className={`font-semibold ${tone}`}>{value}</p>
    </div>
  );
}
 
// Dependency-free SVG chart: profit/loss at expiry vs. how far the price moves.
function PayoffChart({ data }: { data: { move: number; unhedged: number; hedged: number }[] }) {
  const W = 340, H = 150, P = 8;
  const ys = data.flatMap((d) => [d.unhedged, d.hedged]);
  const yMin = Math.min(...ys, 0), yMax = Math.max(...ys, 0);
  const x = (m: number) => P + ((m + 0.3) / 0.6) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - 2 * P);
  const line = (k: "unhedged" | "hedged") => data.map((d, i) => `${i ? "L" : "M"}${x(d.move)},${y(d[k])}`).join(" ");
  return (
    <div>
      <p className="mb-1 text-sm text-zinc-400">Profit or loss at the end date</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl bg-zinc-800" role="img" aria-label="Payoff chart">
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="#52525b" strokeDasharray="3 3" />
        <line x1={x(0)} x2={x(0)} y1={P} y2={H - P} stroke="#52525b" strokeDasharray="3 3" />
        <path d={line("unhedged")} fill="none" stroke="#a1a1aa" strokeWidth={2} />
        <path d={line("hedged")} fill="none" stroke="#34d399" strokeWidth={2.5} />
      </svg>
      <div className="mt-1 flex justify-between text-xs text-zinc-500">
        <span>Price falls 30%</span>
        <span><span className="text-zinc-400">━</span> bet only · <span className="text-emerald-400">━</span> with hedge</span>
        <span>Rises 30%</span>
      </div>
    </div>
  );
}
