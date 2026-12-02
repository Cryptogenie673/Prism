# Fuzzy Markets Trading Helper — What I Found, Built, and Fixed

## 1. What you are building (in plain English)

You are building a **read-only "Trading Helper"** for a Solana prediction-market hackathon. Think of it as a calculator that sits next to a betting market and tells a trader whether the price is fair — it never places a bet or sends a transaction, so it can't break the on-chain flow.

The market itself is unusual: instead of picking one winner, a trader spreads confidence across outcomes (e.g. SOL 100%, ETH 60%, BTC 30%, BNB 10%) and gets a **partial payout** if a lower-weighted coin wins. That's the "fuzzy" idea.

The document contained **6 files / 1,203 lines**:

| File | What it does |
|---|---|
| `tradingHelper.ts` | Core math for two market types — "will the price be above X at time T" (a digital option) and head-to-head ("will SOL beat ETH"). Computes fair odds, hedge size, payoff charts, reads Pyth prices, estimates volatility. |
| `TradingHelper.tsx` | The React panel for those two market types. |
| `fuzzy.ts` | Fuzzy-basket math — LMSR pricing, solving how many shares your stake buys, and simulating 20,000 correlated price paths to estimate each coin's chance of winning. |
| `FuzzyHelper.tsx` | React panel with a confidence slider per coin. |
| `tradingHelper.test.ts` | 45 tests. |
| `fuzzy.test.ts` | 35 tests. |

The financial ideas are sound: a price-above-X bet is priced like a digital option; head-to-head is the same option on the price *ratio* (so a market-wide crash cancels out); fuzzy baskets are ordinary LMSR outcome shares bought in a weighted combination.

## 2. What I did — assemble

- Extracted all 6 files from the Word document **verbatim** and confirmed the line counts match exactly (217 + 208 + 180 + 133 + 290 + 175 = 1,203).
- Added project scaffolding (`package.json`, `tsconfig.json`) so the code runs as a standalone TypeScript project.
- Installed dependencies (`tsx`, `typescript`, React type definitions).

## 3. What I did — check for bugs and stress test

**Baseline:** all 80 delivered tests pass as claimed — 45/45 and 35/35.

I then wrote an **extra 12-case stress/fuzz suite** (`stress.test.ts`) that throws ~11,000 randomized inputs at the math and checks hard invariants:

- 4,000 random single-coin markets → all outputs finite, fair odds stay in [0,1], cost = stake.
- 2,000 random head-to-head markets → YES/NO odds symmetry, A/B swap symmetry, hedge pair legs equal.
- 4,000 random fuzzy baskets → probabilities sum to 1, basket cost = stake, payoff = weight × shares, max loss never exceeds stake.
- 3,000 random LMSR share-solving cases → cost accuracy.
- Extreme values (huge/tiny liquidity, extreme prices, infinity) → no overflow or NaN.

**Result:** the core mathematics passed every invariant. It is well built. The fuzzing exposed no calculation errors.

### Real bugs / gaps I found and fixed

1. **Invalid inputs silently produced `NaN`** instead of failing. A missing price, an out-of-range `yesPrice` (like 1.5), a zero/negative LMSR liquidity `b`, a NaN correlation, or a zero volatility-interval would quietly poison the results with `NaN` that flows into the UI. I added clear up-front validation that throws a descriptive error instead. *(5 stress cases now catch this.)*

2. **The React panels had never been compiled.** The document itself flags this. I installed React types, enabled JSX, and confirmed **both panels now typecheck with zero errors**.

3. **Pyth's public API no longer works as written.** The document said live prices were never tested (no internet in the original sandbox). I tested it against the live network: the Hermes endpoint now returns **HTTP 401 "unauthorized"** — a Bearer API key is required. I added optional API-key support (via argument or `PYTH_API_KEY` env var) that keeps the tests working.

### Things I verified and found to be fine

- The **BNB price feed ID**, written "from memory" and flagged as risky, is actually **correct** — I checked it against the live Pyth feed registry (BNB/USD matches exactly). All four IDs (BTC, ETH, SOL, BNB) are valid.
- The documented bug fix (head-to-head odds adding to 97% instead of 100%) is genuinely fixed — swap symmetry holds across 2,000 random cases.
- The LMSR market-maker loss bound (b × ln N) holds across all fuzzed trades.

## 4. What I did — improve

- Hardened input validation in both math modules (see above).
- Added Bearer API-key support for both live Pyth functions.
- Corrected the stale "BNB ID from memory" comment now that it's verified.
- Added `npm test` / `typecheck` scripts and a clean project layout.

## 5. Final verification

| Check | Result |
|---|---|
| `tradingHelper.test.ts` (original) | 45 passed, 0 failed |
| `fuzzy.test.ts` (original) | 35 passed, 0 failed |
| `stress.test.ts` (new) | 12 passed, 0 failed |
| `priceFeeds.test.ts` (new, mocked) | 9 passed, 0 failed |
| `priceFeeds.test.ts` (LIVE=1) | 11 passed, 0 failed — real prices + vol fetched |
| TypeScript typecheck (incl. React panels) | Clean, 0 errors |

**Total: 101 tests passing offline (103 with live smoke tests).**

## 6. Follow-up: free live prices (no API key)

Pyth's Hermes API now returns **401** without a paid key, so I replaced the live-feed dependency with free public sources in `priceFeeds.ts` and rewired both panels to use it.

- **Tested live sources:** Binance `ticker/price` (free, no key) and CoinGecko `simple/price` (free, no key) both cover BTC/ETH/SOL/BNB. Binance is primary (high rate limits); CoinGecko is automatic fallback and provides a `last_updated_at` timestamp so the original 60-second staleness rule still applies.
- **Volatility fixed too:** the old `fetchRealizedVol` made 25 separate historical requests. `fetchLiveVol` now gets all 25 hourly candles in **one** Binance `klines` request.
- **Robustness:** if one source is down or rate-limited, the other is tried; if both fail, a single combined error is raised instead of a blank panel.
- **Live proof:** `LIVE=1 pnpm test:live` fetched real prices (SOL=71.08, ETH=1650.84, BTC=59025.52, BNB=560.01) and BTC realized vol=0.3566, with no key.
- The original Pyth functions are kept intact with optional Bearer-key support — nothing was removed.

New `priceFeeds.test.ts`: 9 mocked unit tests + 2 live smoke tests, all passing.

## 7. Honest limitations (unchanged, from the original doc)

- No live Pyth fetch confirmed end-to-end because a **paid API key** is now required; the request code is fixed but you'll need a key to use it live.
- Odds assume constant volatility and one shared correlation — treat them as a guide, not a guarantee.
- Hedges are a one-time estimate and drift as time passes.
- Fix-point LMSR for the actual Solana on-chain program is still a roadmap item.
