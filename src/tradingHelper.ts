// tradingHelper.ts
// Pure, testable logic for the Trading Helper. No React, no wallet code.
//
// Key idea: a "price above X at time T" market is a digital option.
// Head-to-head ("A gains more than B") is the same digital option applied to
// the ratio A/B, so one function covers both market types.
 
export type Asset = "BTC" | "ETH" | "SOL" | "BNB";
export type Side = "YES" | "NO";
 
export type Market =
  | { kind: "level"; asset: Asset; strike: number; endTs: number } // endTs = unix seconds
  | { kind: "h2h"; a: Asset; b: Asset; startA: number; startB: number; endTs: number };
 
// ---------- Pyth (Hermes) prices ----------
 
// Official Pyth price feed IDs (USD pairs).
export const PYTH_IDS: Record<Asset, string> = {
  BTC: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  SOL: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  // Verified against the live Pyth feed registry on 2026-12-02 (BNB/USD).
  BNB: "0x2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f",
};

const MAX_PRICE_AGE_SEC = 60; // same staleness rule your on-chain program should enforce

// Pyth's Hermes API now requires a Bearer API key (returns 401 without one).
// Pass it here, or set process.env.PYTH_API_KEY. The request shape stays the
// same so this remains compatible with the Hermes-compatible endpoint and mocks.
function pythHeaders(apiKey?: string): RequestInit {
  // Browser-safe: Vite exposes env vars via import.meta.env; no Node globals.
  const env = import.meta.env as Record<string, string | undefined> | undefined;
  const key = apiKey ?? env?.PYTH_API_KEY ?? env?.VITE_PYTH_API_KEY;
  return key ? { headers: { Authorization: `Bearer ${key}` } } : {};
}

export async function fetchPythPrices(assets: Asset[], apiKey?: string): Promise<Record<Asset, number>> {
  const qs = assets.map((a) => `ids[]=${PYTH_IDS[a]}`).join("&");
  const res = await fetch(`https://hermes.pyth.network/v2/updates/price/latest?${qs}&parsed=true`, pythHeaders(apiKey));
  if (res.status === 401) throw new Error("Pyth request unauthorized (401): a Bearer API key is now required");
  if (!res.ok) throw new Error(`Pyth request failed (${res.status})`);
  const json = await res.json();
  const now = Date.now() / 1000;
  const out = {} as Record<Asset, number>;
  for (const asset of assets) {
    const id = PYTH_IDS[asset].slice(2);
    const p = json.parsed.find((x: any) => x.id === id);
    if (!p) throw new Error(`No Pyth price for ${asset}`);
    if (now - p.price.publish_time > MAX_PRICE_AGE_SEC) throw new Error(`${asset} price is stale`);
    out[asset] = Number(p.price.price) * Math.pow(10, p.price.expo);
  }
  return out;
}
 
// ---------- Math ----------
 
// Standard normal pdf / cdf (Abramowitz-Stegun approximation, error < 1e-7)
const pdf = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
export function cdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = pdf(x);
  const p =
    d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
 
// Rough annualized volatility defaults. Let the user edit these in the UI.
export const DEFAULT_VOL: Record<Asset, number> = { BTC: 0.5, ETH: 0.7, SOL: 0.9, BNB: 0.6 };
export const DEFAULT_CORR = 0.8; // BTC/ETH/SOL tend to move together
 
const YEAR_SEC = 365 * 24 * 3600;
 
export interface DigitalResult {
  fairYes: number; // fair probability that YES wins (0..1)
  // How many dollars of the underlying a YES share behaves like, per 1 share.
  // Positive = a YES share gains when the underlying rises.
  deltaUsdPerShare: number;
}
 
// P(S_T > K) with zero drift. `spot` and `strike` can be a price or a ratio.
// `logDrift` = expected yearly change of ln(spot). Default -σ²/2 (a single coin with zero
// expected return). For a ratio A/B it is -(σA² - σB²)/2, which keeps the market symmetric.
export function digital(
  spot: number, strike: number, vol: number, secondsLeft: number, logDrift = -0.5 * vol * vol
): DigitalResult {
  if (secondsLeft <= 0 || vol <= 0) {
    return { fairYes: spot > strike ? 1 : 0, deltaUsdPerShare: 0 };
  }
  const T = secondsLeft / YEAR_SEC;
  const sd = vol * Math.sqrt(T);
  const d2 = (Math.log(spot / strike) + logDrift * T) / sd;
  return { fairYes: cdf(d2), deltaUsdPerShare: pdf(d2) / sd };
}
 
export interface HelperInput {
  market: Market;
  side: Side;
  yesPrice: number; // market price of YES in dollars, 0..1
  stakeUsd: number; // how much the trader wants to spend
  prices: Partial<Record<Asset, number>>; // live Pyth prices
  vols: Record<Asset, number>;
  corr: number;
  nowTs?: number;
}
 
export interface HelperOutput {
  fairYes: number;
  marketYes: number;
  edge: number; // fair - market for the chosen side, in dollars per share
  verdict: "underpriced" | "overpriced" | "fair";
  shares: number;
  cost: number;
  maxWin: number;
  maxLoss: number;
  expectedValue: number; // using fair odds
  hedge: { label: string; legs: { asset: Asset; direction: "LONG" | "SHORT"; notionalUsd: number }[] };
  refNow: number; // underlying now (price or ratio)
  refStrike: number; // level that decides the market
  chart: { move: number; unhedged: number; hedged: number }[]; // move = % change in underlying
  warnings: string[];
}
 
export function runHelper(inp: HelperInput): HelperOutput {
  const { market, side, yesPrice, stakeUsd, prices, vols, corr } = inp;
  const now = inp.nowTs ?? Date.now() / 1000;
  const secondsLeft = market.endTs - now;
  const warnings: string[] = [];

  // Validate inputs up front so bad data fails loudly instead of leaking NaN into the UI.
  if (!(yesPrice >= 0 && yesPrice <= 1)) throw new Error("yesPrice must be between 0 and 1");
  if (!Number.isFinite(stakeUsd) || stakeUsd < 0) throw new Error("stakeUsd must be a non-negative number");
  if (!Number.isFinite(corr) || corr < -1 || corr > 1) throw new Error("corr must be between -1 and 1");
  if (!Number.isFinite(now) || !Number.isFinite(market.endTs)) throw new Error("timestamps must be finite numbers");

  const need = market.kind === "level" ? [market.asset] : [market.a, market.b];
  for (const a of need) {
    const px = prices[a];
    if (!(typeof px === "number" && Number.isFinite(px) && px > 0)) throw new Error(`Missing or invalid live price for ${a}`);
    const v = vols[a];
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`Missing or invalid volatility for ${a}`);
  }

  let refNow: number, refStrike: number, vol: number;
  let logDrift: number | undefined; // undefined = default single-coin drift
  if (market.kind === "level") {
    refNow = prices[market.asset]!;
    refStrike = market.strike;
    vol = vols[market.asset];
    if (!(Number.isFinite(refStrike) && refStrike > 0)) throw new Error("strike must be a positive number");
  } else {
    const pa = prices[market.a]!, pb = prices[market.b]!;
    refNow = pa / pb;
    refStrike = market.startA / market.startB; // A wins if the ratio ends above where it began
    if (!(Number.isFinite(market.startA) && market.startA > 0 && Number.isFinite(market.startB) && market.startB > 0)) throw new Error("startA and startB must be positive numbers");
    const va = vols[market.a], vb = vols[market.b];
    vol = Math.sqrt(Math.max(va * va + vb * vb - 2 * corr * va * vb, 1e-6));
    logDrift = -0.5 * (va * va - vb * vb);
  }
 
  const { fairYes, deltaUsdPerShare } = digital(refNow, refStrike, vol, secondsLeft, logDrift);
 
  const price = side === "YES" ? yesPrice : 1 - yesPrice;
  const fair = side === "YES" ? fairYes : 1 - fairYes;
  const edge = fair - price;
  const verdict = Math.abs(edge) < 0.02 ? "fair" : edge > 0 ? "underpriced" : "overpriced";
 
  const shares = price > 0 ? stakeUsd / price : 0;
  const cost = stakeUsd;
  const maxWin = shares - cost;
  const expectedValue = shares * fair - cost;
 
  // Hedge: cancel today's exposure. YES gains when the underlying rises, so hedge short; NO is the reverse.
  const sign = side === "YES" ? 1 : -1; // sign of the bet's exposure
  const exposureUsd = sign * shares * deltaUsdPerShare;
  const hedgeUsd = Math.abs(exposureUsd);
  const hedgeShort = exposureUsd > 0; // exposed long -> hedge short
 
  let legs: HelperOutput["hedge"]["legs"];
  if (market.kind === "level") {
    legs = [{ asset: market.asset, direction: hedgeShort ? "SHORT" : "LONG", notionalUsd: hedgeUsd }];
  } else {
    // Exposure is to the ratio A/B: pair trade
    legs = [
      { asset: market.a, direction: hedgeShort ? "SHORT" : "LONG", notionalUsd: hedgeUsd },
      { asset: market.b, direction: hedgeShort ? "LONG" : "SHORT", notionalUsd: hedgeUsd },
    ];
  }
 
  // Payoff at expiry across moves of the underlying (price or ratio) from now.
  // Hedge is static (set once). In real life you re-balance as time passes.
  const chart: HelperOutput["chart"] = [];
  const hedgeSignedExposure = hedgeShort ? -1 : 1;
  for (let m = -0.3; m <= 0.3001; m += 0.01) {
    const endRef = refNow * (1 + m);
    const yesWins = endRef > refStrike;
    const won = side === "YES" ? yesWins : !yesWins;
    const bet = (won ? shares : 0) - cost;
    const hedgePnl = hedgeSignedExposure * hedgeUsd * m;
    chart.push({ move: m, unhedged: bet, hedged: bet + hedgePnl });
  }
 
  if (secondsLeft <= 0) warnings.push("This market has ended. Hedge sizing is no longer meaningful.");
  else if (secondsLeft < 3600) warnings.push("Under 1 hour left: the hedge size changes fast near expiry, so re-check it often.");
  if (yesPrice <= 0.02 || yesPrice >= 0.98) warnings.push("Price is near 0 or 1. Little room to profit and thin liquidity is likely.");
  warnings.push("Fair odds assume constant volatility and no drift. Treat them as a guide, not a guarantee.");
 
  return {
    fairYes, marketYes: yesPrice, edge, verdict, shares, cost, maxWin, maxLoss: cost,
    expectedValue, hedge: { label: market.kind === "level" ? "Single-coin hedge" : "Pair trade", legs },
    refNow, refStrike, chart, warnings,
  };
}
 
// ---------- Volatility from price history ----------
 
// Annualized volatility from evenly spaced prices (e.g. hourly closes).
export function estimateVol(prices: number[], intervalSec: number): number {
  if (!Number.isFinite(intervalSec) || intervalSec <= 0) throw new Error("intervalSec must be a positive number of seconds");
  const clean = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (clean.length < 3) throw new Error("Need at least 3 prices to estimate volatility");
  const r: number[] = [];
  for (let i = 1; i < clean.length; i++) r.push(Math.log(clean[i] / clean[i - 1]));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance) * Math.sqrt(YEAR_SEC / intervalSec);
}
 
// Fetch the last `hours` hourly Pyth prices and return annualized vol.
// Uses Hermes' "price at publish_time" endpoint: one request per sample.
export async function fetchRealizedVol(asset: Asset, hours = 24, apiKey?: string): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  const id = PYTH_IDS[asset];
  const reqs = Array.from({ length: hours + 1 }, (_, i) => nowSec - (hours - i) * 3600);
  const headers = pythHeaders(apiKey);
  const prices = await Promise.all(
    reqs.map(async (t) => {
      const res = await fetch(`https://hermes.pyth.network/v2/updates/price/${t}?ids[]=${id}&parsed=true`, headers);
      if (res.status === 401) throw new Error("Pyth history unauthorized (401): a Bearer API key is now required");
      if (!res.ok) throw new Error(`Pyth history failed (${res.status})`);
      const p = (await res.json()).parsed?.[0];
      if (!p) throw new Error("No history price returned");
      return Number(p.price.price) * Math.pow(10, p.price.expo);
    })
  );
  return estimateVol(prices, 3600);
}
