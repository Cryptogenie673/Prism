import { ASSETS, type Asset } from './assets.ts';
import { demoPayout, INITIAL_DEMO_BALANCE, quoteDemoBudget } from './demoTrade.ts';

export const TIMEFRAMES = {
  '5m': { label: '5 minutes', ms: 5 * 60_000 },
  '15m': { label: '15 minutes', ms: 15 * 60_000 },
  '1h': { label: '1 hour', ms: 60 * 60_000 },
  '24h': { label: '24 hours', ms: 24 * 60 * 60_000 },
} as const;
export type Timeframe = keyof typeof TIMEFRAMES;
export const timeframeIds = Object.keys(TIMEFRAMES) as Timeframe[];
export const SETTLEMENT_GRACE_MS = 2 * 60_000;
export const CANDLE_MS = 60_000;

export const settlementVenues = ['Binance spot', 'Binance.US spot', 'Kraken spot'] as const;
export type SettlementVenue = typeof settlementVenues[number];
export const venueRules = {
  'Binance spot': { quote: 'USDT', method: 'previous-minute-close', minutes: 1, candleMinutes: 1 },
  'Binance.US spot': { quote: 'USDT', method: 'last-traded-minute-close-within-three-minutes', minutes: 3, candleMinutes: 1 },
  'Kraken spot': { quote: 'USD', method: 'previous-five-minute-close', minutes: 5, candleMinutes: 5 },
} as const;

export const venueRuleLabels: Record<SettlementVenue, string> = {
  'Binance spot': 'Previous completed one-minute candle close at each UTC boundary.',
  'Binance.US spot': 'Last traded one-minute close within three minutes before each UTC boundary.',
  'Kraken spot': 'Previous completed five-minute candle close at each UTC boundary.',
};

export interface BoundaryPrices {
  boundary: number;
  venue: SettlementVenue;
  quote: 'USDT' | 'USD';
  prices: Record<Asset, bigint>;
  // Phase 3 persisted Binance global snapshots before these fields were explicit.
  method?: typeof venueRules[SettlementVenue]['method'];
  observedAt?: Record<Asset, number>;
}

type Resolution =
  | { kind: 'winner'; winner: Asset; close: BoundaryPrices; at: number }
  | { kind: 'void'; reason: 'tie' | 'unavailable'; close: BoundaryPrices | null; at: number };

export interface DemoMarket {
  id: string;
  timeframe: Timeframe;
  startsAt: number;
  endsAt: number;
  q: number[];
  history: number[][];
  open: BoundaryPrices | null;
  resolution: Resolution | null;
}

export interface DemoPosition {
  id: number;
  marketId: string;
  name: string;
  shares: number;
  cost: bigint;
  weights: number[];
}

export interface DemoLedger {
  revision: number;
  balance: bigint;
  markets: Record<string, DemoMarket>;
  positions: DemoPosition[];
}

export function emptyDemoLedger(): DemoLedger {
  return { revision: 0, balance: INITIAL_DEMO_BALANCE, markets: {}, positions: [] };
}

export function marketFor(timeframe: Timeframe, now: number): DemoMarket {
  const ms = TIMEFRAMES[timeframe].ms;
  const startsAt = Math.floor(now / ms) * ms;
  return {
    id: `${timeframe}:${startsAt}`, timeframe, startsAt, endsAt: startsAt + ms,
    q: ASSETS.map(() => 0), history: [ASSETS.map(() => 1 / ASSETS.length)],
    open: null, resolution: null,
  };
}

export function ensureMarkets(ledger: DemoLedger, now: number): DemoLedger {
  const missing = timeframeIds.map(id => marketFor(id, now)).filter(market => !ledger.markets[market.id]);
  if (!missing.length) return ledger;
  const markets = { ...ledger.markets };
  for (const market of missing) markets[market.id] = market;
  return { ...ledger, markets };
}

export function isTradable(market: DemoMarket, now: number) {
  return market.open !== null && market.resolution === null && now >= market.startsAt && now < market.endsAt;
}

export function placeDemoTrade(
  ledger: DemoLedger, id: string, tradeCount: number, budget: bigint, weights: number[], name: string, now: number
): DemoLedger {
  const market = ledger.markets[id];
  if (!market || !isTradable(market, now)) throw new Error('This market is no longer open for predictions.');
  if (tradeCount !== market.history.length - 1) throw new Error('This market changed. Review the updated quote.');
  const trade = quoteDemoBudget(market.q, weights, budget);
  if (!trade || trade.charge > ledger.balance) throw new Error('Insufficient demo credits or invalid quote.');
  const position = {
    id: (ledger.positions[0]?.id ?? 0) + 1, marketId: id, name,
    shares: trade.shares, cost: trade.charge, weights: [...weights],
  };
  return {
    ...ledger, balance: ledger.balance - trade.charge, positions: [position, ...ledger.positions],
    markets: { ...ledger.markets, [id]: { ...market, q: trade.newQ, history: [...market.history, trade.probabilities] } },
  };
}

export function atBoundary(snapshot: BoundaryPrices | null, boundary: number): snapshot is BoundaryPrices {
  if (!snapshot || snapshot.boundary !== boundary
    || !settlementVenues.includes(snapshot.venue)) return false;
  const rule = venueRules[snapshot.venue];
  if (snapshot.quote !== rule.quote || boundary % (rule.candleMinutes * CANDLE_MS) !== 0) return false;
  const legacy = snapshot.venue === 'Binance spot' && snapshot.method === undefined && snapshot.observedAt === undefined;
  if (!legacy && (snapshot.method !== rule.method || !snapshot.observedAt)) return false;
  return ASSETS.every(asset => {
    const price = snapshot.prices?.[asset];
    const time = snapshot.observedAt?.[asset];
    return typeof price === 'bigint' && price > 0n && (legacy || (
      typeof time === 'number' && Number.isSafeInteger(time) && time >= boundary - rule.minutes * CANDLE_MS
      && time < boundary && (time + 1) % (rule.candleMinutes * CANDLE_MS) === 0
    ));
  });
}

export function highestReturn(open: BoundaryPrices, close: BoundaryPrices): Asset | null {
  let best: Asset = ASSETS[0];
  let tie = false;
  for (const asset of ASSETS.slice(1)) {
    const left = close.prices[asset] * open.prices[best];
    const right = close.prices[best] * open.prices[asset];
    if (left > right) {
      best = asset;
      tie = false;
    } else if (left === right) {
      tie = true;
    }
  }
  return tie ? null : best;
}

export function positionResult(position: DemoPosition, market: DemoMarket) {
  const resolution = market.resolution;
  if (!resolution) return { status: 'Active', payout: null, net: null } as const;
  if (resolution.kind === 'void') return { status: 'Refunded', payout: position.cost, net: 0n } as const;
  const payout = demoPayout(position.weights, position.shares, ASSETS.indexOf(resolution.winner));
  const net = payout - position.cost;
  return { status: net > 0n ? 'Won' : net < 0n ? 'Lost' : 'Break even', payout, net } as const;
}

export function applyMarketEvidence(
  ledger: DemoLedger, id: string, opening: BoundaryPrices | null, closing: BoundaryPrices | null, now: number
): DemoLedger {
  const market = ledger.markets[id];
  if (!market || market.resolution) return ledger;
  const open = market.open ?? (atBoundary(opening, market.startsAt) ? opening : null);
  let resolution: Resolution | null = null;
  if (now >= market.endsAt) {
    if (open && atBoundary(closing, market.endsAt) && open.venue === closing.venue && open.quote === closing.quote) {
      const winner = highestReturn(open, closing);
      resolution = winner
        ? { kind: 'winner', winner, close: closing, at: now }
        : { kind: 'void', reason: 'tie', close: closing, at: now };
    } else if (now >= market.endsAt + SETTLEMENT_GRACE_MS) {
      resolution = { kind: 'void', reason: 'unavailable', close: null, at: now };
    }
  }
  if (market.open === open && !resolution) return ledger;
  const updated = { ...market, open, resolution };
  const credit = resolution ? ledger.positions.reduce((total, position) =>
    position.marketId === id ? total + (positionResult(position, updated).payout ?? 0n) : total, 0n) : 0n;
  return { ...ledger, balance: ledger.balance + credit, markets: { ...ledger.markets, [id]: updated } };
}

export function countdown(end: number, now: number) {
  const seconds = Math.max(0, Math.ceil((end - now) / 1_000));
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`;
}
