# Prism

**Prism lets you trade which crypto will move the most — not just whether it goes up.**

A four-outcome (SOL, ETH, BNB, BTC) confidence-weighted LMSR prediction market on **Solana Devnet (test money only)**. The winner is the asset with the largest percentage change.

---

## The problem

Every exchange hands you the same two buttons: **buy** or **sell**. One coin, one direction, and hope. If you're wrong, you lose.

But that's not how traders actually think. Real opinions sound like: *"I think SOL outperforms ETH this hour."* *"I'm fairly sure BTC wins, but I want some exposure if ETH runs instead."*

There's no clean way to say that today. So people either don't trade it, or they fake it with a pile of positions and mental math.

## What Prism is

A market with **four coins** — **SOL, ETH, BNB, BTC** — and a **time window**: 5 minutes, 15 minutes, 1 hour, or 24 hours.

When the clock runs out, **whichever coin moved the biggest percentage wins.**

Here's the twist: **you don't have to pick just one.** You give each coin a confidence weight, from 0% to 100%.

> Say **100% SOL** and **60% ETH**. If ETH wins, your ETH side pays 60% of a full payout. If SOL wins, you get the full thing.

You're not guessing a single outcome. You're saying exactly how sure you are about several at once — which is what a real view looks like.

## How to use it — four steps

1. **Open the app.** No wallet, no signup, no real money. You start with demo credits.
2. **Pick a timeframe**, then tick the coins you like — or set your own confidence weights.
3. **Type how much you want to spend.** Before you confirm, the ticket shows exactly what you'll be charged, what's left over, and what you win or lose in *every* outcome.
4. **Watch it settle.** When the window closes, the winner is set from real exchange prices. Your portfolio shows the payout.

That's it. If you can use a shopping cart, you can use Prism.

Run it locally:

```bash
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Then open <http://127.0.0.1:5173> in Demo mode. See [Run the integrated demo locally](#run-the-integrated-demo-locally) for details.

## Why it's different

- **The price moves as people trade** — so you can see what the crowd believes, live, instead of guessing.
- **Fair value sits right in the ticket.** A beginner can see whether they're overpaying without doing a single calculation.
- **Every outcome is priced at once.** One trade expresses a whole thesis, not one narrow bet.

## This is just the beginning

Four coins is where we start. **It is not where we stop.**

The long-term goal is to open up **all of crypto** — every major coin, plus the **Solana meme coins** that move fastest and matter most to this community — so anyone can put **any two coins head to head**:

> SOL vs BONK. WIF vs POPCAT. ETH vs BTC. Whatever thesis you actually have.

More coins means more pairs. More pairs means **real choice**, instead of everyone crowded into the same handful of markets. The engine is already built around multiple weighted outcomes, so a wider coin list is the same design pointed at more assets — not a different product.

The honest hard part: every new coin needs a price feed we can trust at both ends of the window. That's the work ahead, and we'd rather name it than skip it.

## Where we are, plainly

Running on **Solana devnet** with **virtual credits**. The on-chain program handles real SOL in local testing. **No mainnet funds, ever, without approval.**

We think you can judge a team by how clearly it states its limits. That's ours.

## TL;DR (30 seconds)

> Every exchange asks one question: up or down? Prism asks a better one: **which coin wins, and how sure are you?**
>
> Pick four coins, pick a timeframe, weight your confidence. The winner is whoever moved the most. Demo credits, no wallet, four clicks to your first trade.
>
> Four coins today. All of crypto and Solana meme coins tomorrow — any pair, head to head.

---

## For developers

**Never deploy to mainnet or testnet.**

Everything below is the build, deploy, verification and trust-model detail. If you only read one section, read [Trust model (stated plainly)](#trust-model-stated-plainly).

### Deployment and chain identity

- Network: **Devnet only.** Frontend defaults to `clusterApiUrl('devnet')`; set `VITE_DEVNET_RPC` to a dedicated free-tier RPC so demo traffic does not depend on the rate-limited public endpoint.
- Program ID (IDL address): `8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc` (upgradeable, owned by BPFLoaderUpgradeable).
- Upgrade authority: `Cth38YNaxab4e1ozgqch8yPvjTssFVD6YhfLMrB93ddV`.

Build and deploy (Devnet only):

```bash
npm ci
cargo build-sbf --manifest-path programs/fuzzy-markets/Cargo.toml
solana program deploy --url https://api.devnet.solana.com \
  --program-id 8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc \
  target/deploy/fuzzy_markets.so
```

See [docs/DEVNET_RUNBOOK.md](docs/DEVNET_RUNBOOK.md) for the full pre-deploy evidence checklist, authority proof, rollback procedure, and the local-validator rehearsal. Funded mode is enabled only against a pinned local validator via `VITE_FUNDED_LOCAL_RPC` / `VITE_FUNDED_LOCAL_GENESIS` / `VITE_FUNDED_LOCAL_PROGRAM_SHA256`; it is disabled on hosted previews.

### Trust model (stated plainly)

Demo trades use virtual credits stored in the browser. Where live on-chain markets are used, **resolution is trusted and server-side from a single price venue** (Binance spot, CoinGecko as indicative fallback); there is no decentralized oracle. The sponsor is a trusted outcome reporter. Trading Helper hedges and fair-value figures are **advisory estimates**, not guarantees. On-chain deployment requires owner approval; no mainnet funds are involved.

### Prism development checks

Use Node.js 24 for the frontend and its TypeScript tests.

```sh
npm ci
npm run build
npm run lint
npm test
```

#### Run the integrated demo locally

Use Node.js 24, then run the following from the repository root.

```bash
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open http://127.0.0.1:5173 in Demo mode. No wallet is needed to trade credits. Select one or more Standard outcomes, or set Custom confidence weights, then enter a spending amount such as `10`. The ticket shows the actual charge, any unspent budget, and conditional payouts and net results. Demo charges use cents and shares use four decimal places. Winning payouts are rounded down to cents. The optional wallet balance display uses Solana Devnet.

#### Timed demo markets

Choose **5 minutes**, **15 minutes**, **1 hour**, or **24 hours**. Windows repeat on UTC boundaries. Each window has its own LMSR book. Trade once to see the book change, then switch timeframes to check that the others are independent. Leave the page open across an expiry, or reopen it later, and check Portfolio for the resulting payout, loss, or refund. The public demo settles automatically.

For unopened markets the app first tries Binance global spot. It uses the traded close of the minute immediately before each UTC boundary. If either global host cannot provide the complete opening snapshot, Binance.US spot is a separate USDT fallback. On that venue the app uses the latest traded minute close in the three fully elapsed minutes before each boundary. The market keeps its chosen venue and observation rule for settlement. Every asset must have valid evidence at both boundaries. The app compares close/open ratios before rounding. Top ties void immediately when the candles are available. The browser retries unavailable data for up to two minutes after close while open. On reopening later it tries the exact historical observations before voiding. Refunds credit the recorded charge once.

The current price display prefers timestamped trades from the selected market's venue and can fall back to indicative CoinGecko USD. When the current and opening data differ by venue or quote currency, the app leaves the return blank and explains why. During outages, open **Why is trading paused?** to see exchange and HTTP details.

`npm run dev` and the Vercel Node functions under `api/` share the same read-only price handler, cache and evidence rules. The browser tries the same-origin endpoint first. If the API route is missing or the server cannot connect to any eligible upstream, the browser can retry directly using the same pinned venue for an open market. An upstream rate limit, regional response, or invalid candle still returns an error. The function code is ready for a separately approved Preview test. Verify upstream access and a complete live settlement from the intended Vercel runtime before a production release.

Credits, books, and market history persist in IndexedDB for the same browser profile and origin. Tabs share the saved ledger, and the browser serializes purchases and settlements. UTC market IDs and the evidence rule are the same for every browser. Separate browsers have their own liquidity, and a browser's access to the feeds can affect whether its expired market settles or refunds. Clearing site data clears the demo ledger.

A future shared demo would use a small server-side collector to archive each immutable candle set by market ID, a transactional ledger with wallet or session identity, and an idempotent settlement worker that atomically finalizes a market and applies entitlements. Browser clients would read the same book and evidence from the service. This phase adds no backend.

#### Diagnose live price connectivity

On Windows with Node.js 24, run `npm.cmd run diagnose:prices` from the checkout. It compares system DNS, A and AAAA queries, ordinary Node fetch, IPv4-first Node, environment-proxy Node, and curl IPv4 and IPv6. It reports proxy setting presence without printing URLs or credentials. If curl uses a proxy, the family flags describe the proxy connection leg. A completed HTTP response, including 403 or 451, distinguishes reachable transport from a DNS, connection, or TLS failure.

Chrome can use Windows or managed proxy/PAC settings, while Node's environment-proxy mode reads the proxy variables supplied at startup. If your network administrator already configured an approved `HTTPS_PROXY`, set `$env:NODE_USE_ENV_PROXY = '1'` in the PowerShell session before starting Vite or running the live check. For a certificate trust error on an approved inspecting proxy, Node 24.6 or later can use the Windows trust store with `NODE_USE_SYSTEM_CA=1`. Keep TLS verification enabled.

Run `npm.cmd run test:live-prices` on a permitted network. It reports upstream HTTP and CORS diagnostics, fetches current quotes and both boundaries for the latest completed five-minute market, then runs settlement and duplicate-credit checks with the exchange's real candles and a virtual test position. Cloud default Node lookup returned `EAI_AGAIN`, and enabling the configured proxy exposed an HTTP 403 at CONNECT. These are observations from Cloud. The Windows timeout cause and a live Vercel Preview remain verification gates.

#### Settlement feed options

- **Binance Global and Binance.US** supply the existing exchange-based USDT evidence. Each is its own venue. Availability and adequate traded candles must be verified from local and Vercel egress. [Binance market data](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md) · [Binance.US API](https://docs.binance.us/)
- **Pyth Hermes** is the first oracle candidate to validate for a separate USD market version. Its authenticated historical endpoint selects the first update at or after a requested UTC second. Confirm all four feed IDs, archive access, publication delay, and confidence bounds with real data. Store the signed payload and require a matching feed ID, timestamp window, and confidence rule at both ends. The current Solana account value alone cannot recreate an earlier boundary. [Historical Hermes updates](https://docs.pyth.network/api-reference/hermes/price-updates-at-time) · [Solana verification](https://docs.pyth.network/pro/use-prices-on-blockchain/solana)
- **Chainlink Data Streams** is a second candidate. Its authenticated historical reports support timestamp queries and Solana verification. Confirm coverage and access for SOL, BTC, ETH, and BNB in the same quote currency and test report validity for each boundary. The free public settlement viewer lags by at least 15 minutes, beyond this demo's refund window. [Data Streams API](https://docs.chain.link/data-streams/reference/data-streams-api) · [Settlement verifier](https://docs.chain.link/data-streams/reference/data-streams-api/settlement-verifier)
- **CoinGecko** remains an indicative USD feed. Historical range sampling depends on range and product tier, so a successful current quote does not supply the existing minute-candle evidence. [Historical range granularity](https://docs.coingecko.com/reference/coins-id-market-chart-range)

An oracle would use a new provider and observation policy on new markets only. The present exchange rules, evidence checks, and refund paths still govern open markets.

For fixture-SOL trading, follow [Local funded frontend](#local-funded-frontend).

For the legacy Anchor program, use Anchor CLI 0.32.1 and Solana CLI 2.3.0. The workspace selects stable Rust for host checks and IDL generation. Keep host builds on stable to avoid the affected nightly AVX-512 backend in the locked `curve25519-dalek` version. Solana uses its bundled compiler for the SBF build. [RustSec advisory](https://rustsec.org/advisories/RUSTSEC-2026-0620)

From the repository root, run:

```sh
cargo fmt --all --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked
cargo build-sbf -- --locked
mkdir -p target/idl
anchor idl build --out "$PWD/target/idl/fuzzy_markets.json" -- --locked
```

These commands produce the SBF program and generated IDL locally under `target/`. Running the two build steps separately preserves the existing Devnet program ID when a local build keypair differs.

### Funded markets

The funded instructions accept native SOL in separate program-owned market vaults. The React frontend continues to use virtual credits. The legacy market and position accounts retain their existing layouts and instructions.

Funded markets fix liquidity at 100 shares and the full-share payout unit at 10,000,000 lamports. Weights use 0–10,000 basis points per outcome and can sum above 10,000. The maximum buy is 1,000 shares and each outcome is capped at 100,000 shares of exposure. For two, three, and four outcomes, minimum seed collateral is 693,147,181, 1,098,612,289, and 1,386,294,362 lamports respectively, plus account rent.

- `create_funded_market` initializes a market and its vault and deposits the sponsor’s seed in one transaction. Derive the market PDA from `funded-market`, the sponsor pubkey, and the little-endian 8-byte nonce. Derive the vault from `funded-vault` and the market pubkey.
- `open_funded_position` creates the trader’s position PDA using `funded-position`, the market pubkey, and the trader pubkey. The first purchase can include position creation in the same transaction.
- `quote_funded_buy` returns the price in lamports, the market sequence, and the expiration slot. `buy_funded_position` recomputes the price and rejects stale sequences, invalid expirations, and prices above the trader’s cap. The cap covers the purchase price. Transaction fees and account rent are separate.
- Pricing uses directed integer bounds throughout. Each successful quote charges between the exact rounded-up LMSR cost and two lamports above it. Each buy checks that the rent-excluded vault covers both the largest prospective outcome liability and refunds of all purchase payments.

After building SBF, run `npm run test:funded` with Solana CLI 2.3.0 on the path. The suite starts an isolated loopback validator with a temporary ledger, loads the program at genesis, and uses locally minted fixture lamports.

The sponsor can resolve with a winning outcome and an evidence hash after close and before the deadline. An empty market can be cancelled early by the sponsor. After the deadline, anyone can cancel an unresolved market. Traders can claim the winning payout or reclaim their exact purchase payments on cancellation. The sponsor can withdraw terminal vault surplus only after reserving all outstanding claims and vault rent. See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the lifecycle rules and trust assumptions.

#### Local funded frontend

Funded mode is disabled in ordinary builds and on hosted previews. For local development, run a loopback validator with the current `target/deploy/fuzzy_markets.so` loaded at genesis using `--bpf-program` and the program ID in `Anchor.toml`. Use fixture SOL only. Configure Vite with:

- `VITE_FUNDED_LOCAL_RPC` set to the validator’s `http://127.0.0.1:<port>` endpoint.
- `VITE_FUNDED_LOCAL_GENESIS` set to the output of `solana genesis-hash --url http://127.0.0.1:<port>`.
- `VITE_FUNDED_LOCAL_PROGRAM_SHA256` set to the SHA-256 of the local SBF file.

Open Vite on loopback and choose Funded mode. Enter an SOL spending amount after selecting a market and outcomes. The UI sizes the purchase using the program’s whole-share quotes and displays any unspent amount, the separate network fee and position rent, and the estimated wallet debit. After a stale quote, refresh it before confirming.

The UI verifies the local genesis and immutable genesis-loaded executable before preparing transactions. The signer is checked again before raw submission. The Devnet program remains disabled for funded requests.

Run `npm run test:funded-browser` with the SBF file built, Solana CLI 2.3.0 on the path, and Chromium available. Set `FUNDED_CHROMIUM` for a custom executable or install Chromium with `npx playwright-core install chromium`. The test starts its own isolated validator and Vite servers, mints fixture balances locally, and never uses a connected wallet. Set `FUNDED_SCREENSHOT_DIR` to save browser captures.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

### React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

### Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

You can also install [eslint-plugin-react-x](https://npmx.dev/package/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://npmx.dev/package/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```
