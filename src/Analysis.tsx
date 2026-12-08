// Analysis.tsx — the analysis layer for Fuzzy Markets.
// Combines the collaborator's live LMSR market state (q, b) with the
// read-only trading helper math (fair odds, hedging, Monte Carlo) and
// free no-key live prices from Binance / CoinGecko.
//
// Read-only: never sends a transaction.

import { useEffect, useMemo, useState } from "react";
import { ASSETS, ASSET_DETAILS, type Asset } from "./assets";
import type { HelperOutput, Market } from "./tradingHelper";
import { DEFAULT_CORR, DEFAULT_VOL, runHelper } from "./tradingHelper";
import { livePricesFresh, type LivePrices } from "./priceFeeds";
import { fetchDemoLive } from "./demoPriceClient.ts";
import { PriceFeedStatus } from "./PriceFeedStatus.tsx";
import { runFuzzy } from "./fuzzy";
import { analysisBasis } from "./analysisContext";
import type { DemoMarket } from "./demoMarkets";
import { probabilities } from "./lmsr";

const usd = (n: number, d = 2) =>
  (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, {
    maximumFractionDigits: d, minimumFractionDigits: d,
  });
const pct = (n: number, d = 1) => (n * 100).toFixed(d) + "%";
const scenarioStake = (value: number) =>
  Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, value)) : 0;
const credits = (amount: number) => `${amount.toFixed(2)} credits`;
const tone = (n: number) => (n > 0.005 ? "up" : n < -0.005 ? "down" : "flat");

function modelVerdict({ verdict, edge }: HelperOutput) {
  if (verdict === "fair") return "Price close to model estimate";
  return `Model estimate is ${(Math.abs(edge) * 100).toFixed(1)} percentage points ${edge > 0 ? "higher" : "lower"}`;
}

function monthEndTs(): number {
  const now = new Date();
  return Math.floor(new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime() / 1000);
}

export default function Analysis({ q, market, now, enabled = true }: {
  q: number[]; market?: DemoMarket | null; now: number; enabled?: boolean;
}) {
  // Use the market's own settlement venue so the live prices are comparable with its locked opening snapshot.
  const venue = market?.open?.venue ?? "Binance spot";
  const [feed, setFeed] = useState<{ latest: LivePrices; start: LivePrices } | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [weights, setWeights] = useState([100, 30, 30, 30]);
  const [basketStake, setBasketStake] = useState(50);
  const [levelStake, setLevelStake] = useState(100);
  const [h2hStake, setH2hStake] = useState(100);
  const [levelYesPct, setLevelYesPct] = useState(50);
  const [h2hYesPct, setH2hYesPct] = useState(50);
  const [strikeInput, setStrikeInput] = useState("");
  const [sandboxEnd] = useState(monthEndTs);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const latest = await fetchDemoLive(controller.signal, venue);
        if (controller.signal.aborted) return;
        setFeed(previous => ({
          latest,
          start: previous?.start.source === latest.source ? previous.start : latest
        }));
        setFeedError(null);
      } catch (error) {
        if (!controller.signal.aborted) {
          setFeedError(error instanceof Error ? error.message : "Could not load prices");
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 5_000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, venue]);

  const latest = !feedError && feed && livePricesFresh(feed.latest, now) ? feed.latest : null;
  const sandboxStart = latest ? feed?.start.prices : undefined;
  const prices = latest?.prices;
  // A real market is analysed from its locked opening prices and real end time; otherwise a labelled sandbox.
  const basisResult = useMemo(
    () => analysisBasis(market, latest, { startPrices: sandboxStart, endTs: sandboxEnd, q }, now),
    [market, latest, sandboxStart, sandboxEnd, q, now]
  );
  const basis = basisResult.ok ? basisResult.basis : null;
  const startPrices = basis?.startPrices;
  const endTs = basis?.endTs ?? sandboxEnd;
  const qUsed = basis?.q ?? q;
  const marketProbs = probabilities(qUsed);
  const btc = prices?.BTC;
  const strike = strikeInput ? Number(strikeInput) : btc ? Math.max(1, Math.round(btc / 1000) * 1000) : 0;

  const basket = useMemo(() => {
    if (!startPrices || !prices) return null;
    return runFuzzy({
      assets: ASSETS,
      startPrices, prices, endTs, q: qUsed,
      weights: weights.map(weight => weight / 100),
      stakeUsd: basketStake,
    });
  }, [startPrices, prices, endTs, qUsed, weights, basketStake]);

  const level = useMemo(() => {
    if (!prices || !Number.isFinite(strike) || strike <= 0) return null;
    const market: Market = { kind: "level", asset: "BTC", strike, endTs };
    return runHelper({
      market, side: "YES", yesPrice: levelYesPct / 100, stakeUsd: levelStake,
      prices, vols: DEFAULT_VOL, corr: DEFAULT_CORR,
    });
  }, [prices, strike, endTs, levelYesPct, levelStake]);

  const h2h = useMemo(() => {
    if (!prices || !startPrices) return null;
    const market: Market = {
      kind: "h2h", a: "SOL", b: "ETH", startA: startPrices.SOL, startB: startPrices.ETH, endTs,
    };
    return runHelper({
      market, side: "YES", yesPrice: h2hYesPct / 100, stakeUsd: h2hStake,
      prices, vols: DEFAULT_VOL, corr: DEFAULT_CORR,
    });
  }, [prices, startPrices, endTs, h2hYesPct, h2hStake]);

  const change = (asset: Asset) => startPrices && prices ? prices[asset] / startPrices[asset] - 1 : 0;

  const setW = (index: number, weight: number) =>
    setWeights(previous => previous.map((value, i) => i === index ? weight : value));

  return (
    <section className="analysis-page">
      <div className="market-header">
        <div className="market-category">Decision support · read-only</div>
        <h1>Trading Helper</h1>
        <p>
          Compare LMSR prices with model estimates and explore hypothetical hedges.
          Estimates depend on assumptions about price movements and can differ from actual outcomes.
        </p>
        <PriceFeedStatus live={latest} lastLive={feed?.latest} unavailable={Boolean(!latest && (feedError || feed))} />
      </div>

      {feedError && <details className="feed-recovery"><summary>Price-feed diagnostics</summary><p>{feedError}</p></details>}
      <p className="muted-note" role="note">{basisResult.ok ? basisResult.basis.label : basisResult.reason}</p>

      {/* Live price strip */}
      <div className="price-strip">
        {ASSETS.map((a, index) => (
          <div className="price-card" key={a}>
            <div className="price-card-head">
              <span className="asset-icon" style={{ color: ASSET_DETAILS[a].color }}>{a[0]}</span>
              <div className="asset-name">
                <strong>{ASSET_DETAILS[a].name}</strong>
                <small>{a}</small>
              </div>
            </div>
            <strong className="price-value">
              {prices && latest ? `${prices[a].toLocaleString(undefined, { maximumFractionDigits: 2 })} ${latest.quote}` : "—"}
            </strong>
            <div className="price-meta">
              <span className={tone(change(a))}>
                {startPrices ? `${change(a) >= 0 ? "+" : ""}${pct(change(a), 2)}` : "—"}
              </span>
              <span>market {pct(marketProbs[index], 1)}</span>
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
            <button onClick={() => setWeights(ASSETS.map(asset => (asset === "SOL" ? 100 : 0)))}>All-in on SOL</button>
            <button onClick={() => setWeights(ASSETS.map(() => 25))}>Spread evenly</button>
            <label className="inline-stake">
              <span>Budget (credits)</span>
              <input type="number" min={1} value={basketStake}
                onChange={(e) => setBasketStake(scenarioStake(e.target.valueAsNumber))} />
            </label>
          </div>

          {ASSETS.map((a, i) => (
            <div className="weight-row" key={a}>
              <div className="weight-row-head">
                <strong style={{ color: ASSET_DETAILS[a].color }}>{a}</strong>
                <span className={tone(change(a))}>
                  {startPrices ? `${change(a) >= 0 ? "+" : ""}${pct(change(a), 2)}` : "—"}
                </span>
                <span className="weight-pct">{weights[i]}%</span>
              </div>
              <input type="range" min={0} max={100} step={5} value={weights[i]}
                onChange={(e) => setW(i, Number(e.target.value))}
                style={{ accentColor: ASSET_DETAILS[a].color }} aria-label={`${a} confidence`} />
              {basket && (
                <div className="weight-row-foot">
                  <span>market {pct(basket.marketProbs[i], 1)} · ours {pct(basket.fairProbs[i], 1)}</span>
                  <span className={tone(basket.profits[i])}>
                    if {a} wins {credits(basket.profits[i])}
                  </span>
                </div>
              )}
            </div>
          ))}

          {basket && (
            <>
              <div className="stat-grid">
                <Stat label="Worst case" value={credits(Math.min(...basket.profits))} kind="down" />
                <Stat label="Best case" value={credits(basket.maxWin)} kind="up" />
                <Stat label="Expected" value={credits(basket.expectedValue)} kind={tone(basket.expectedValue)} />
              </div>
              <div className="compare-box">
                <strong>Compared with going all-in on {ASSETS[basket.singlePick.index]}</strong>
                <Row k="Chance of profit" v={`${pct(basket.probProfit, 0)} vs ${pct(basket.singlePick.probProfit, 0)}`} />
                <Row k="Worst case" v={`${credits(Math.min(...basket.profits))} vs ${credits(-basket.singlePick.maxLoss)}`} />
                <Row k="Expected profit" v={`${credits(basket.expectedValue)} vs ${credits(basket.singlePick.expectedValue)}`} />
                <Row k="Max market-maker loss" v={credits(basket.maxMarketMakerLoss)} />
              </div>
            </>
          )}
        </div>

        {/* Price-level + head-to-head helpers */}
        <div className="analysis-stack">
          <div className="analysis-card">
            <div className="section-heading">
              <h3>Price level · is it fairly priced?</h3>
              <small>Hypothetical BTC threshold at the end date</small>
            </div>
            <div className="input-row">
              <label>Strike $<input type="number" min={1} step={100}
                value={strikeInput || (strike ? String(strike) : "")}
                onChange={(e) => setStrikeInput(e.target.value)} /></label>
              <label>Scenario stake ($)<input type="number" min={1} value={levelStake}
                onChange={(e) => setLevelStake(scenarioStake(e.target.valueAsNumber))} /></label>
              <label>Scenario YES price (%)<input type="number" min={1} max={99}
                value={levelYesPct}
                onChange={e => setLevelYesPct(Math.min(99, Math.max(1, Number(e.target.value))))} /></label>
            </div>
            {level ? (
              <>
                <div className={`verdict verdict-${level.verdict}`}>
                  {modelVerdict(level)}
                </div>
                <Row k="Scenario YES price" v={pct(level.marketYes, 1)} />
                <Row k="Our estimate" v={pct(level.fairYes, 1)} />
                <div className="stat-grid">
                  <Stat label="Max loss" value={usd(-level.maxLoss)} kind="down" />
                  <Stat label="Max win" value={usd(level.maxWin)} kind="up" />
                  <Stat label="Expected" value={usd(level.expectedValue)} kind={tone(level.expectedValue)} />
                </div>
                <div className="hedge-box">
                  <strong>Advisory hedge</strong>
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
              <small>Hypothetical SOL/ETH ratio at the end date</small>
            </div>
            <div className="input-row">
              <label>Scenario stake ($)<input type="number" min={1} value={h2hStake}
                onChange={(e) => setH2hStake(scenarioStake(e.target.valueAsNumber))} /></label>
              <label>Scenario YES price (%)<input type="number" min={1} max={99}
                value={h2hYesPct}
                onChange={e => setH2hYesPct(Math.min(99, Math.max(1, Number(e.target.value))))} /></label>
            </div>
            {h2h ? (
              <>
                <div className={`verdict verdict-${h2h.verdict}`}>
                  {modelVerdict(h2h)}
                </div>
                <Row k="SOL/ETH now" v={h2h.refNow.toFixed(4)} />
                <Row k="Needs to end above" v={h2h.refStrike.toFixed(4)} />
                <Row k="Our estimate" v={pct(h2h.fairYes, 1)} />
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
      <small>Profit / loss at the end date</small>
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
