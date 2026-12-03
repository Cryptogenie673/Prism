// Analysis.tsx — the analysis layer for Fuzzy Markets.
// Combines the collaborator's live LMSR market state (q, b) with the
// read-only trading helper math (fair odds, hedging, Monte Carlo) and
// free no-key live prices from Binance / CoinGecko.
//
// Read-only: never sends a transaction.

import { useEffect, useMemo, useState } from "react";
import type { Asset, Market, Side } from "./tradingHelper";
import { DEFAULT_CORR, DEFAULT_VOL, runHelper } from "./tradingHelper";
import { fetchLivePrices } from "./priceFeeds";
import { runFuzzy } from "./fuzzy";
import { probabilities } from "./lmsr";

const ASSETS: Asset[] = ["SOL", "BTC", "ETH", "BNB"];
const COLORS: Record<Asset, string> = {
  SOL: "#c5f36b", BTC: "#f7931a", ETH: "#8495ff", BNB: "#f3ba2f",
};
const NAMES: Record<Asset, string> = {
  SOL: "Solana", BTC: "Bitcoin", ETH: "Ethereum", BNB: "BNB",
};

const usd = (n: number, d = 2) =>
  (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, {
    maximumFractionDigits: d, minimumFractionDigits: d,
  });
const pct = (n: number, d = 1) => (n * 100).toFixed(d) + "%";
const tone = (n: number) => (n > 0.005 ? "up" : n < -0.005 ? "down" : "flat");

function monthEndTs(): number {
  const now = new Date();
  return Math.floor(new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime() / 1000);
}

export default function Analysis({ q, b }: { q: number[]; b: number }) {
  const [prices, setPrices] = useState<Partial<Record<Asset, number>>>({});
  const [startPrices, setStartPrices] = useState<Record<Asset, number> | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  // Weights as 0–100 percentages; runFuzzy takes 0–1.
  const [weights, setWeights] = useState<number[]>([100, 30, 30, 30]);
  const [basketStake, setBasketStake] = useState(50);
  const [levelStake, setLevelStake] = useState(100);
  const [h2hStake, setH2hStake] = useState(100);
  const [strikeInput, setStrikeInput] = useState<string>("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const p = await fetchLivePrices(ASSETS);
        if (!alive) return;
        setPrices(p);
        setStartPrices((prev) => prev ?? { ...p } as Record<Asset, number>);
        setFeedError(null);
        setLive(true);
      } catch (e) {
        if (alive) {
          setFeedError(e instanceof Error ? e.message : "Could not load prices");
          setLive(false);
        }
      }
    };
    void load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const marketProbs = probabilities(q); // from the collaborator's LMSR engine
  const endTs = useMemo(() => monthEndTs(), []);
  const btc = prices.BTC;
  const strike = strikeInput ? Number(strikeInput) : (btc ? Math.round(btc / 1000) * 1000 : 0);

  const basket = useMemo(() => {
    if (!startPrices || !ASSETS.every((a) => prices[a] != null)) return null;
    return runFuzzy({
      assets: ASSETS,
      startPrices,
      prices: prices as Record<Asset, number>,
      vols: DEFAULT_VOL,
      corr: DEFAULT_CORR,
      endTs, q, b,
      weights: weights.map((w) => w / 100),
      stakeUsd: basketStake,
    });
  }, [startPrices, prices, endTs, q, b, weights, basketStake]);

  const levelMarket: Market = useMemo(
    () => ({ kind: "level", asset: "BTC", strike: strike || 1, endTs }),
    [strike, endTs],
  );
  const level = useMemo(() => {
    if (!btc || !(strike > 0)) return null;
    return runHelper({
      market: levelMarket, side: "YES" as Side,
      yesPrice: marketProbs[ASSETS.indexOf("BTC")],
      stakeUsd: levelStake,
      prices: { BTC: btc }, vols: DEFAULT_VOL, corr: DEFAULT_CORR,
    });
  }, [btc, strike, levelMarket, levelStake, marketProbs]);

  const h2hMarket: Market = useMemo(() => ({
    kind: "h2h", a: "SOL", b: "ETH",
    startA: startPrices?.SOL ?? 1, startB: startPrices?.ETH ?? 1, endTs,
  }), [startPrices, endTs]);
  const h2h = useMemo(() => {
    if (!startPrices || prices.SOL == null || prices.ETH == null) return null;
    return runHelper({
      market: h2hMarket, side: "YES" as Side,
      yesPrice: marketProbs[ASSETS.indexOf("SOL")] / (marketProbs[0] + marketProbs[2] || 1),
      stakeUsd: h2hStake,
      prices: { SOL: prices.SOL, ETH: prices.ETH },
      vols: DEFAULT_VOL, corr: DEFAULT_CORR,
    });
  }, [startPrices, prices, h2hMarket, h2hStake, marketProbs]);

  const change = (a: Asset) =>
    startPrices && prices[a] != null ? (prices[a]! / startPrices[a] - 1) : 0;

  const setW = (i: number, v: number) =>
    setWeights(weights.map((w, j) => (j === i ? v : w)));

  return (
    <section className="analysis-page">
      <div className="market-header">
        <div className="market-category">Decision support · read-only</div>
        <h1>Trading Helper</h1>
        <p>
          Live prices meet fair-value math. This layer never trades — it shows what the
          market implies versus what the models estimate, and how you could hedge.
        </p>
        <span className={`market-status feed-badge ${live ? "feed-live" : ""}`}>
          {live ? "● Live · free feed (no API key)" : feedError ? `⚠ ${feedError}` : "Loading prices…"}
        </span>
      </div>

      {/* Live price strip */}
      <div className="price-strip">
        {ASSETS.map((a) => (
          <div className="price-card" key={a}>
            <div className="price-card-head">
              <span className="asset-icon" style={{ color: COLORS[a] }}>{a[0]}</span>
              <div className="asset-name">
                <strong>{NAMES[a]}</strong>
                <small>{a}</small>
              </div>
            </div>
            <strong className="price-value">
              {prices[a] != null ? usd(prices[a]!) : "—"}
            </strong>
            <div className="price-meta">
              <span className={tone(change(a))}>
                {startPrices ? `${change(a) >= 0 ? "+" : ""}${pct(change(a), 2)}` : "—"}
              </span>
              <span>market {pct(marketProbs[ASSETS.indexOf(a)], 1)}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="analysis-grid">
        {/* Fuzzy basket */}
        <div className="analysis-card">
          <div className="section-heading">
            <h3>Fuzzy basket · fair value</h3>
            <small>Your weights vs. the LMSR crowd</small>
          </div>

          <div className="quick-row">
            <button onClick={() => setWeights(ASSETS.map((_, i) => (i === 0 ? 100 : 0)))}>All-in on SOL</button>
            <button onClick={() => setWeights(ASSETS.map(() => 25))}>Spread evenly</button>
            <label className="inline-stake">
              <span>$</span>
              <input type="number" min={1} value={basketStake}
                onChange={(e) => setBasketStake(Math.max(0, Number(e.target.value)))} />
            </label>
          </div>

          {ASSETS.map((a, i) => (
            <div className="weight-row" key={a}>
              <div className="weight-row-head">
                <strong style={{ color: COLORS[a] }}>{a}</strong>
                <span className={tone(change(a))}>
                  {change(a) >= 0 ? "+" : ""}{pct(change(a), 2)}
                </span>
                <span className="weight-pct">{weights[i]}%</span>
              </div>
              <input type="range" min={0} max={100} step={5} value={weights[i]}
                onChange={(e) => setW(i, Number(e.target.value))}
                style={{ accentColor: COLORS[a] }} aria-label={`${a} confidence`} />
              {basket && (
                <div className="weight-row-foot">
                  <span>market {pct(basket.marketProbs[i], 1)} · ours {pct(basket.fairProbs[i], 1)}</span>
                  <span className={tone(basket.profits[i])}>
                    if {a} wins {usd(basket.profits[i])}
                  </span>
                </div>
              )}
            </div>
          ))}

          {basket && (
            <>
              <div className="stat-grid">
                <Stat label="Worst case" value={usd(-basket.maxLoss)} kind="down" />
                <Stat label="Best case" value={usd(basket.maxWin)} kind="up" />
                <Stat label="Expected" value={usd(basket.expectedValue)} kind={tone(basket.expectedValue)} />
              </div>
              <div className="compare-box">
                <strong>Compared with going all-in on {ASSETS[basket.singlePick.index]}</strong>
                <Row k="Chance of profit" v={`${pct(basket.probProfit, 0)} vs ${pct(basket.singlePick.probProfit, 0)}`} />
                <Row k="Worst case" v={`${usd(-basket.maxLoss)} vs ${usd(-basket.singlePick.maxLoss)}`} />
                <Row k="Expected profit" v={`${usd(basket.expectedValue)} vs ${usd(basket.singlePick.expectedValue)}`} />
                <Row k="Max market-maker loss" v={usd(basket.maxMarketMakerLoss)} />
              </div>
            </>
          )}
        </div>

        {/* Price-level + head-to-head helpers */}
        <div className="analysis-stack">
          <div className="analysis-card">
            <div className="section-heading">
              <h3>Price level · is it fairly priced?</h3>
              <small>BTC above strike at month end</small>
            </div>
            <div className="input-row">
              <label>Strike $<input type="number" min={1} step={100}
                value={strikeInput || (strike ? String(strike) : "")}
                onChange={(e) => setStrikeInput(e.target.value)} /></label>
              <label>Stake $<input type="number" min={1} value={levelStake}
                onChange={(e) => setLevelStake(Math.max(0, Number(e.target.value)))} /></label>
            </div>
            {level ? (
              <>
                <div className={`verdict verdict-${level.verdict}`}>
                  {level.verdict === "fair" ? "Fairly priced"
                    : level.verdict === "underpriced"
                      ? `Cheap — worth ~${pct(level.edge, 1)} more than you pay`
                      : `Expensive — you pay ~${pct(-level.edge, 1)} more than it's worth`}
                </div>
                <Row k="Market says YES" v={pct(level.marketYes, 1)} />
                <Row k="Our estimate" v={pct(level.fairYes, 1)} />
                <div className="stat-grid">
                  <Stat label="Max loss" value={usd(-level.maxLoss)} kind="down" />
                  <Stat label="Max win" value={usd(level.maxWin)} kind="up" />
                  <Stat label="Expected" value={usd(level.expectedValue)} kind={tone(level.expectedValue)} />
                </div>
                <div className="hedge-box">
                  <strong>Hedge to cancel risk (on the side)</strong>
                  {level.hedge.legs.map((l) => (
                    <Row key={l.asset} k={`${l.direction} ${l.asset}`} v={usd(l.notionalUsd, 0)} />
                  ))}
                </div>
                <PayoffChart data={level.chart} />
              </>
            ) : <p className="muted-note">Waiting for a live BTC price…</p>}
          </div>

          <div className="analysis-card">
            <div className="section-heading">
              <h3>Head-to-head · will SOL beat ETH?</h3>
              <small>Ratio market vs. free-feed prices</small>
            </div>
            <div className="input-row">
              <label>Stake $<input type="number" min={1} value={h2hStake}
                onChange={(e) => setH2hStake(Math.max(0, Number(e.target.value)))} /></label>
            </div>
            {h2h ? (
              <>
                <div className={`verdict verdict-${h2h.verdict}`}>
                  {h2h.verdict === "fair" ? "Fairly priced"
                    : h2h.verdict === "underpriced"
                      ? `Cheap — worth ~${pct(h2h.edge, 1)} more`
                      : `Expensive — you pay ~${pct(-h2h.edge, 1)} more`}
                </div>
                <Row k="SOL/ETH now" v={h2h.refNow.toFixed(4)} />
                <Row k="Needs to end above" v={h2h.refStrike.toFixed(4)} />
                <div className="stat-grid">
                  <Stat label="Max loss" value={usd(-h2h.maxLoss)} kind="down" />
                  <Stat label="Max win" value={usd(h2h.maxWin)} kind="up" />
                  <Stat label="Expected" value={usd(h2h.expectedValue)} kind={tone(h2h.expectedValue)} />
                </div>
              </>
            ) : <p className="muted-note">Waiting for live SOL/ETH prices…</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value, kind }: { label: string; value: string; kind: string }) {
  return (
    <div className="stat">
      <small>{label}</small>
      <strong className={kind}>{value}</strong>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="summary-row">
      <span>{k}</span>
      <strong>{v}</strong>
    </div>
  );
}

function PayoffChart({ data }: { data: { move: number; unhedged: number; hedged: number }[] }) {
  const W = 560, H = 150, P = 10;
  const ys = data.flatMap((d) => [d.unhedged, d.hedged]);
  const yMin = Math.min(...ys, 0), yMax = Math.max(...ys, 0);
  const x = (m: number) => P + ((m + 0.3) / 0.6) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - 2 * P);
  const line = (k: "unhedged" | "hedged") =>
    data.map((d, i) => `${i ? "L" : "M"}${x(d.move).toFixed(1)},${y(d[k]).toFixed(1)}`).join(" ");
  return (
    <div className="payoff-wrap">
      <small>Profit / loss at month end</small>
      <svg viewBox={`0 0 ${W} ${H}`} className="payoff-chart" role="img" aria-label="Payoff chart">
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="#3a424d" strokeDasharray="4 4" />
        <line x1={x(0)} x2={x(0)} y1={P} y2={H - P} stroke="#3a424d" strokeDasharray="4 4" />
        <path d={line("unhedged")} fill="none" stroke="#8495ff" strokeWidth={2} />
        <path d={line("hedged")} fill="none" stroke="#c5f36b" strokeWidth={2.5} />
      </svg>
      <div className="chart-footer">
        <span>−30%</span>
        <span><span style={{ color: "#8495ff" }}>━</span> bet only · <span style={{ color: "#c5f36b" }}>━</span> with hedge</span>
        <span>+30%</span>
      </div>
    </div>
  );
}
