# React + TypeScript + Vite

## Fuzzy Markets development checks

Use Node.js 24 for the frontend and its TypeScript tests.

```sh
npm ci
npm run build
npm run lint
npm test
```

### Run the integrated demo locally

Use Node.js 24, then run the following from the repository root.

```bash
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open http://127.0.0.1:5173 in Demo mode. No wallet is needed to trade credits. Select one or more Standard outcomes, or set Custom confidence weights, then enter a spending amount such as `10`. The ticket shows the actual charge, any unspent budget, and conditional payouts and net results. Demo charges use cents and shares use four decimal places. Winning payouts are rounded down to cents. The optional wallet balance display uses Solana Devnet.

### Timed demo markets

Choose **5 minutes**, **15 minutes**, **1 hour**, or **24 hours**. Windows repeat on UTC boundaries. Each window has its own LMSR book. Trade once to see the book change, then switch timeframes to check that the others are independent. Leave the page open across an expiry, or reopen it later, and check Portfolio for the resulting payout, loss, or refund. The public demo settles automatically.

Opening and closing observations are the close of the fully elapsed one-minute Binance spot USDT candle immediately preceding each boundary. Every asset must have a valid observation at both boundaries. The app compares close/open ratios before rounding. Top ties void immediately when the candles are available. The browser retries unavailable data for up to two minutes after close while open. On reopening later it tries the exact historical observations before voiding. Refunds credit the recorded charge once.

The current price display uses timestamped Binance trades and can fall back to CoinGecko USD. It suppresses the return when the current and opening quotes are incomparable. Both exchange hosts for settlement serve the same Binance spot market. During outages, the demo waits for verified opening prices before accepting any order.

Credits, books, and market history persist in IndexedDB for the same browser profile and origin. Tabs share the saved ledger, and the browser serializes purchases and settlements. UTC market IDs and the evidence rule are the same for every browser. Separate browsers have their own liquidity, and a browser's access to the feeds can affect whether its expired market settles or refunds. Clearing site data clears the demo ledger.

A future shared demo would use a small server-side collector to archive each immutable candle set by market ID, a transactional ledger with wallet or session identity, and an idempotent settlement worker that atomically finalizes a market and applies entitlements. Browser clients would read the same book and evidence from the service. This phase adds no backend.

The managed Cloud proxy denied CONNECT to the Binance and CoinGecko hosts before reaching the exchanges. Test live data from a network that allows those hosts. If they are inaccessible, the app shows the feed failure and will refund already traded markets when settlement evidence is unavailable. The browser suite uses controlled HTTP fixtures and verifies these paths without network access.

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

## Funded markets

The funded instructions accept native SOL in separate program-owned market vaults. The React frontend continues to use virtual credits. The legacy market and position accounts retain their existing layouts and instructions.

Funded markets fix liquidity at 100 shares and the full-share payout unit at 10,000,000 lamports. Weights use 0–10,000 basis points per outcome and can sum above 10,000. The maximum buy is 1,000 shares and each outcome is capped at 100,000 shares of exposure. For two, three, and four outcomes, minimum seed collateral is 693,147,181, 1,098,612,289, and 1,386,294,362 lamports respectively, plus account rent.

- `create_funded_market` initializes a market and its vault and deposits the sponsor’s seed in one transaction. Derive the market PDA from `funded-market`, the sponsor pubkey, and the little-endian 8-byte nonce. Derive the vault from `funded-vault` and the market pubkey.
- `open_funded_position` creates the trader’s position PDA using `funded-position`, the market pubkey, and the trader pubkey. The first purchase can include position creation in the same transaction.
- `quote_funded_buy` returns the price in lamports, the market sequence, and the expiration slot. `buy_funded_position` recomputes the price and rejects stale sequences, invalid expirations, and prices above the trader’s cap. The cap covers the purchase price. Transaction fees and account rent are separate.
- Pricing uses directed integer bounds throughout. Each successful quote charges between the exact rounded-up LMSR cost and two lamports above it. Each buy checks that the rent-excluded vault covers both the largest prospective outcome liability and refunds of all purchase payments.

After building SBF, run `npm run test:funded` with Solana CLI 2.3.0 on the path. The suite starts an isolated loopback validator with a temporary ledger, loads the program at genesis, and uses locally minted fixture lamports.

The sponsor can resolve with a winning outcome and an evidence hash after close and before the deadline. An empty market can be cancelled early by the sponsor. After the deadline, anyone can cancel an unresolved market. Traders can claim the winning payout or reclaim their exact purchase payments on cancellation. The sponsor can withdraw terminal vault surplus only after reserving all outstanding claims and vault rent. See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the lifecycle rules and trust assumptions.

### Local funded frontend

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

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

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
