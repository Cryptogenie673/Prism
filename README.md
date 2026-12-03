# fuzzy-2-mine

# Fuzzy Markets — Trading Helper

Read-only trading analysis for Solana prediction markets: price-level, head-to-head, and confidence-weighted "fuzzy" baskets. It only reads prices and shows numbers — it never sends a transaction.

## Live website

```bash
pnpm install
pnpm dev           # http://localhost:5173
```

The site has three tabs — Price level, Head-to-head, Fuzzy basket — using free live prices (Binance + CoinGecko fallback). Built with Vite + React; `pnpm build` produces `dist/`.

## Run it

```bash
pnpm install
pnpm test          # runs all 4 suites (101 tests)
pnpm test:live     # also hits the real free APIs (needs internet)
npx tsc --noEmit   # typecheck, including the React panels
```

Run individual suites:

```bash
npx tsx tradingHelper.test.ts   # 45 tests
npx tsx fuzzy.test.ts           # 35 tests
npx tsx stress.test.ts          # 12 fuzz/invariant tests
```

## Files

| File | Purpose |
|---|---|
| `tradingHelper.ts` | Core math: fair odds, hedge sizing, payoff charts, volatility. Pyth fetch kept for optional API-key use. |
| `priceFeeds.ts` | **Free live prices** — Binance primary + CoinGecko fallback, and 1-request volatility from Binance klines. No API key. |
| `TradingHelper.tsx` | React panel for price-level and head-to-head markets (Tailwind). |
| `fuzzy.ts` | LMSR pricing, basket solver, best-performer simulation, full basket analysis. |
| `FuzzyHelper.tsx` | React panel with a confidence slider per coin. |
| `*.test.ts` | 80 delivered tests + 12 stress tests. |
| `REPORT.md` | Plain-English write-up of what was assembled, fixed, and tested. |

## Live prices (free, no API key)

Both React panels now use `fetchLivePrices` from `priceFeeds.ts`:

```ts
import { fetchLivePrices, fetchLiveVol, fetchLiveSnapshot } from "./priceFeeds";

const prices = await fetchLivePrices(["BTC", "ETH", "SOL", "BNB"]);
const btcVol = await fetchLiveVol("BTC", 24);        // one klines request
const { prices, vols, errors } = await fetchLiveSnapshot(["BTC", "SOL"]);
```

- **Binance** `ticker/price` is tried first (high rate limits, live), **CoinGecko** `simple/price` is the automatic fallback (true USD, includes a freshness timestamp).
- Volatility uses **one** Binance `klines` request for 25 hourly candles instead of 25 separate historical requests.
- If both price sources fail, you get one combined error message rather than a blank screen.
- The legacy Pyth functions remain available with optional Bearer-key support if you later get an API key.

All four price-feed IDs were verified against the live Pyth registry; both free sources cover BTC/ETH/SOL/BNB.

See `REPORT.md` for details and known limitations.
