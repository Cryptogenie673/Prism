# Fuzzy Markets agent handoff

Updated 5 December 2026, Africa/Lagos. The private GitHub repository is [fuzzy-markets/fuzzy-markets](https://github.com/fuzzy-markets/fuzzy-markets). Project owners are Cryptogenie673 and pabloab1. The team’s submission deadline is **Tuesday, 8 December 2026 at 4:00 p.m. ET (10:00 p.m. WAT)**, as recorded in the collaborator handoff. Confirm it in the submission portal.

See the [Devnet URL preflight record](DEVNET_PREFLIGHT_STATUS.md) for the latest runner and hosted-build status.

The [virtual-credit-only Vercel Preview](VERCEL_PREVIEW_039C9A6.md) is Ready. Its hosted Binance and Kraken observations passed five-minute settlement checks. The owner verified the shareable link in Incognito without signing in. Use the [submission checklist](HACKATHON_SUBMISSION_CHECKLIST.md) for remaining gates and demo order.

**Start here.** Use `release-candidate` for product review, PR #8 for Devnet smoke tooling, and PR #9 for product reliability. **The funded Devnet smoke test is complete and independently verified.** Keep the completed journal and ten finalized signatures. The owner’s Windows PC is verified separately for dedicated Helius RPC connectivity and remains available for future authorized runs. [Devnet smoke result](DEVNET_SMOKE_RESULT.md)

## Product and architecture

| Surface | Current behavior |
| --- | --- |
| Demo Markets and Portfolio | React, TypeScript, and Vite. Users spend virtual credits on Standard binary selections or Custom independent confidence weights. SOL, BTC, ETH, and BNB compete on percentage return in UTC-aligned 5-minute, 15-minute, 1-hour, and 24-hour markets. Each market has its own LMSR book. Trades move the book; price observations determine the winner. Positions, balances, and settlement are browser-local (IndexedDB, with same-origin tab coordination). Globally shared markets and balances are unfinished. |
| Demo price evidence | Local Vite and Vercel use shared validation and same-origin adapter routes for current prices and historical candles. Binance Global is the first-choice settlement venue. The market locks compatible evidence at opening, closes automatically, and voids and refunds tied or unreliable results. CoinGecko USD is indicative only. PR #9 adds Kraken USD as a further pre-opening fallback. |
| Analysis and Trading Helper | The standalone Analysis tab remains. The prediction ticket and Portfolio use canonical LMSR and payout functions to show conditional returns, maximum loss, and model estimates where the evidence supports them. Market-implied probabilities and model estimates are distinct. |
| Funded mode | Anchor program on Solana, generated IDL at `src/fuzzy_markets.json`, Wallet Standard, and `src/funded/` client. Separate `FundedMarket`, `FundedPosition`, and `MarketVault` PDAs preserve legacy layouts. Collateral is SOL. Bounded integer LMSR, slot expiration, and an execution cost cap govern buys. The frontend must verify cluster genesis, deployed hash, and authority. Local-validator and explicitly configured Devnet modes use test SOL. |
| Funded settlement | The sponsor selects the winner after the closing slot and records an evidence hash. The program authenticates the sponsor and checks the commitment format. Evidence verification is external. Expired unresolved markets can be cancelled permissionlessly, refunds equal recorded trade payments, claims are one-time, and sponsor withdrawals reserve rent and outstanding obligations. Fees and rent are separate from trade payments. |
| Practice mode in PR #9 | An explicitly simulated, wallet-free fuzzy prediction, settlement, and Practice Portfolio. Practice balance and outcomes are isolated in memory and reset on reload. This is the dependable demo path when exchanges are unavailable. |

Read [AGENTS.md](../AGENTS.md), [PROJECT_CONTEXT.md](../PROJECT_CONTEXT.md), [ROADMAP.md](../ROADMAP.md), [the Devnet configuration](DEVNET.md), [the runbook](DEVNET_RUNBOOK.md), and [the security and governance review](STAGE_10_SECURITY.md). Some baseline documentation describes earlier local-only builds or an older program snapshot. Use the finalized observations below and the reviewed PR #8 procedure for the current smoke test. Deployment and upgrade instructions in the older docs require their own approval.

## Completed work and unfinished phases

| Track | Progress |
| --- | --- |
| Foundation | Integrated the original virtual-credit demo, collaborator’s Trading Helper and Analysis, and the Anchor workspace, host build, generated IDL, and LMSR validation. PRs #1–#3 are merged. |
| Stage 10 Phase 1 | SOL seed collateral, isolated vaults, integer LMSR, weighted purchases, and price and expiry guards. |
| Stage 10 Phase 2 | Sponsor resolution, exact paid-cost refunds, weighted payout and one-time claims, and surplus withdrawals subject to reserve checks. |
| Stage 10 Phase 3 | Funded creation, quotes, buys, resolution, cancellation, claims, wallet UI and Portfolio wired to the pinned local validator. |
| Stage 10 Phase 4 | Concurrency, collateral and lifecycle hardening, governance review, and Devnet readiness and rollback documentation. The trust and independent audit requirements for real funds remain open. |
| Stage 11 Phase 1 | Integrated the collaborator’s Analysis capability with the existing frontend while preserving the funded program and SOL collateral. |
| Stage 11 Phase 2 | Owner-approved spend-first trading with canonical sizing, Standard and Custom weights, quote precision, and Portfolio tracking. PR #9 separately repairs the funded slippage cap so it cannot exceed entered spend. |
| Stage 11 Phase 3 | Owner-approved local testing of timed markets, real Binance exchange data, automatic settlement and refunds, and persisted Portfolio. On Windows, changing IPv4 DNS resolved Binance Global connectivity. Three live five-minute markets showed a 10-credit loss, a 10-credit break-even, and a 19.09-credit payout on a 10-credit position. Hosted verification and shared market state are outstanding. |
| Stage 11 Phase 4 | Trading Helper integrated into the ticket and Portfolio with live updates and explicit uncertainty. The standalone Analysis tab remains. The Windows case-insensitive module conflict was repaired in `4f22795`. Phase 5 is paused. |
| Product audit Phase 1 | Implemented in draft PR #9. Funded cost cap, feed safety and status, and offline practice are tested locally. Hosted exchange access and real Kraken settlement are still unverified. |
| Product audit Phase 2 | Awaiting owner approval. Keep separate from the already-approved Stage 11 Phase 2. |

## Branches and pull requests

GitHub heads and PR states were checked on 5 December 2026. Fetch before starting new work. The short SHAs identify reference points, including open stacks whose code also appears in the release candidate. Those PRs retain their own review status.

| Branch | Head | Review state or purpose |
| --- | --- | --- |
| `main` | `a8eac32` | Includes merged [PR #3](https://github.com/fuzzy-markets/fuzzy-markets/pull/3) |
| `combined-app` | `63bfaeb` | Existing combined application baseline. Preserve it. |
| `release-candidate` | `80b350d` | Release baseline with the SBPFv3 Devnet configuration and original smoke script |
| `feature/funded-market-settlement` | `4b2adf0` | [PR #4](https://github.com/fuzzy-markets/fuzzy-markets/pull/4), open into `main` |
| `feature/funded-frontend` | `79757a0` | [PR #5](https://github.com/fuzzy-markets/fuzzy-markets/pull/5), open into settlement |
| `feature/funded-security-hardening` | `de0986c` | [PR #6](https://github.com/fuzzy-markets/fuzzy-markets/pull/6), open into funded frontend |
| `feature/stage-11-product-integration` | `4f22795` | [PR #7](https://github.com/fuzzy-markets/fuzzy-markets/pull/7), draft into security hardening. Stage 11 references are `b522d3b`, `7872cf3`, `cd447f6`, `14b6393`, and `4f22795`. |
| `fix/devnet-smoke-readiness` | `428b4d7` | [PR #8](https://github.com/fuzzy-markets/fuzzy-markets/pull/8), draft into `release-candidate` |
| `fix/product-reliability` | `ba0d23a` | [PR #9](https://github.com/fuzzy-markets/fuzzy-markets/pull/9), draft into `release-candidate` |
| `patch/stale-quote-devnet` | `37ea9d4` | Historical Devnet patch. Use the release candidate for current program identity. |
| `trading-helper` | `4d18039` | Collaborator’s standalone Trading Helper reference |

### PR #8 Devnet smoke repairs

- Calculates funding from the four-outcome seed, live account rents, sampled fees, trade limits, safety buffers, and existing wallet balances. The earlier 0.15 SOL sponsor allocation is obsolete.
- Uses `FundedClient.quote` with each intended trader’s public key and waits for the recorded closing slot. Its short market lasts 240 slots. Both planned trades must match the final exposure and sequence before the sponsor resolves.
- Requires an HTTPS Devnet RPC, four distinct authorized signers, the pinned local binary, and explicit execution. Potentially credential-bearing RPC errors are suppressed.
- Flushes each public transaction signature to a persistent journal before broadcasting. On restart it reconciles earlier signatures before preparing a new transaction. It stops on unresolved or failed signatures and never automatically resubmits them.
- Regression coverage includes funding, quote simulation, close timing, missing keys and interrupted runs. This revision completed the funded Devnet lifecycle. The operator preserved the original deployment payer and used three fresh smoke identities under explicit owner approval. [Finalized result and reconciliation](DEVNET_SMOKE_RESULT.md)

### PR #9 product reliability

- Uses one executable SOL cap for previews, balance checks and submission. The cap is the lower of entered spend and the quote plus its existing 2% price-movement allowance. Trade risk uses that cap; estimated fee and position rent appear separately.
- Tries Binance Global, Binance.US, then Kraken before locking an opening. Kraken requires a completed five-minute USD candle with trades for every asset at the required UTC boundary. An opened market retains the same venue, quote and rule at closing. The UI reports feed availability, source, currency and last verified time.
- Adds offline Practice mode with editable independent weights, canonical pricing and payouts, and a separate Portfolio.
- Verification recorded 47 TypeScript tests, 11 local-validator tests, 8 Chromium tests, and a successful build and lint. The hosted project had no release-candidate deployment to verify. Workspace DNS and proxy policy blocked real exchange requests. Kraken was fixture-verified. Keep its live availability marked unverified until the full five-minute test passes through a permitted environment.

## Devnet deployment and funding

The following were independently checked by read-only public Devnet RPC on 5 December 2026.

| Field | Verified value |
| --- | --- |
| Genesis | `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` |
| Executable program | `8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc` |
| ProgramData PDA | `8kDbA52xVCdi7HQgvU8MyoDZk4PadvBis6usNiJZSLr9` |
| Loader | `BPFLoaderUpgradeab1e11111111111111111111111` |
| Upgrade authority and smoke deployment payer | `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw` |
| Last deployment slot and finalized read | `529404828` and `529820869` |
| SHA-256, with loader header excluded and trailing zero bytes removed | `eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4` |
| Deployment payer balance, finalized slot `529820868` | **10.221467225 Devnet SOL** (10,221,467,225 lamports) |
| Rent for market (507 B), vault (40 B), position (113 B) | 1,635,125; 432,600; 620,575 lamports, respectively |
| Sample one-signature fee, finalized slot `529820929` | 5,000 lamports |

A matching local release binary was independently verified at `/workspace/fuzzy-markets-devnet-smoke/target/deploy/fuzzy_markets.so` in the audited checkout. It is an ignored artifact. The partner’s agent may need the original artifact from the release operator. Verify it using `npm run devnet:program-hash -- /path/to/fuzzy_markets.so`. The release was built with the Agave 4.5 toolchain, SBPFv3, platform-tools v1.56 and Anchor 0.32.1. If rebuilding from the pinned source, retain Cargo resolver `2`, use the locked dependencies, and require the exact verified hash. Local-validator fixture builds can differ. An authorized read-only program dump can cross-check the deployed bytes, while the release artifact or reproducible build provides the source-to-deployment check.

The four-outcome seed is **1,386,294,362 lamports**. Using the sampled fees and rent, PR #8 budgets **1.408377087 SOL** for the sponsor and **0.105630575 SOL** for each trader. With all three wallets starting at zero, the payer needs **1.619653237 SOL**, including three transfer fees. The sponsor target includes three signature fees and a 0.02 SOL buffer. Each trader target includes the 0.1 SOL buy cap, position rent, two fees and a 0.005 SOL buffer. Actual top-ups subtract finalized balances and the script rechecks fees and funds at execution. The payer balance covers the estimate; spending authority and the other wallet balances remain to be verified.

## Secure inputs for a future authorized run

| Input or blocker | Resolution |
| --- | --- |
| Original deployment payer `fuzzy-devnet-deploy.json` | Have the owner retrieve the existing file from approved private custody and mount it for the execution identity. Derive the public key locally and compare it to the pinned authority above. |
| `smoke-sponsor.json`, `smoke-winner.json`, `smoke-loser.json` | The completed run used the three owner-authorized signers listed in the [smoke result](DEVNET_SMOKE_RESULT.md). For any future run, confirm signer identity and custody against the next approval and preserve the completed run's journal. |
| Helius Devnet access | Verified on the owner’s Windows PC on 5 December 2026. The owner reported that both PowerShell and Node.js matched the pinned genesis. Node.js used the process-scoped `DEVNET_SMOKE_RPC_URL` and returned `Dedicated RPC verified as Devnet`. Inject the secret again for a new session. Cloud egress to Helius remains blocked. |
| Release binary and journal | Set `DEVNET_SMOKE_PROGRAM_BINARY` if the matching artifact is outside `target/deploy/fuzzy_markets.so`. Recover and preserve any prior journal and its market history. Put `DEVNET_SMOKE_JOURNAL_PATH` in a durable owner-only directory if the key mount is read-only or temporary. |
| Authorization | Get explicit approval to broadcast the bounded Devnet lifecycle with those exact identities and the reviewed PR #8 revision. A funded wallet and a configured endpoint are prerequisites. Neither constitutes execution approval. |

Use `DEVNET_SMOKE_WALLET_DIR` to point the script to the private wallet directory, or use the ignored `wallets/` directory. On POSIX use an owner-only directory (mode `0700`) and regular owner-owned files (mode `0600`). Windows users should restrict both directory and file ACLs to the operator account. Display public keys only with `solana-keygen pubkey <file>`. Do not generate replacements for existing identities or put private keys, seed phrases, or credential-bearing URLs in chat, Git, screenshots, shell history, or logs.

The owner reports configuring all five Vercel values for Production and Preview. The values to check on any later **approved** hosted build are `VITE_FUNDED_NETWORK=devnet`, `VITE_DEVNET_RPC`, `VITE_FUNDED_DEVNET_GENESIS`, `VITE_FUNDED_DEVNET_PROGRAM_SHA256`, and `VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY`. Use the pins above. Vite exposes `VITE_*` values to the browser. A browser-exposed Devnet endpoint needs its own restricted key and quota. Keep the smoke runner credential separate and private. Settings being present does not establish that a deployed build uses them. Production remains out of scope.

## Windows runner setup

Use a private local PowerShell window under the account that controls the Windows checkout and signing files. Prefer the owner’s approved secret manager if it can launch a process with `DEVNET_SMOKE_RPC_URL` injected. Keep the variable process-scoped. The child `node` or `npm.cmd` process inherits it. For a one-off preflight without a secret-manager integration, the following masked prompt sets the variable only for the read-only check and clears it afterward. Run it in a fresh shell with verbose logging and transcription off. Enter the endpoint only at the prompt.

```powershell
$rpcSecret = Read-Host 'Dedicated Helius Devnet HTTPS endpoint' -AsSecureString
$rpcPointer = [IntPtr]::Zero
try {
    $rpcPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($rpcSecret)
    $env:DEVNET_SMOKE_RPC_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($rpcPointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($rpcPointer)
    $rpcPointer = [IntPtr]::Zero

    @'
try {
  const url = new URL(process.env.DEVNET_SMOKE_RPC_URL);
  if (url.protocol !== 'https:' || url.hostname !== 'devnet.helius-rpc.com'
    || url.username || url.password) throw new Error();
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error();
  const { result } = await response.json();
  if (result !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG') throw new Error();
  console.log('Dedicated RPC verified as Devnet');
} catch {
  console.error('Dedicated RPC verification failed');
  process.exitCode = 1;
}
'@ | node --input-type=module
} finally {
    if ($rpcPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($rpcPointer)
    }
    $rpcSecret.Dispose()
    Remove-Item Env:DEVNET_SMOKE_RPC_URL -ErrorAction SilentlyContinue
}
```

For a future approved run, stage the four authorized keypair files under private Windows ACLs, verify the matching release binary, and set a persistent private `DEVNET_SMOKE_JOURNAL_PATH`. Keep the completed journal in private custody. Inject the endpoint for the approved process and clear it afterward. Keep the endpoint out of source files, persistent environment settings, and command arguments.

## Resume the Devnet smoke test

This procedure applies to a future explicitly approved smoke run. The recorded market and ten transactions are finalized. Reconcile them with the [public evidence](DEVNET_SMOKE_RESULT.md#independent-read-only-verification).

1. **Check out the reviewed repair branch.** Use a clean private checkout and fetch the remote. Check that the PR #8 head is `428b4d7` or an owner-reviewed successor. The original smoke script on `release-candidate` lacks the repairs.

   ```bash
   git fetch origin
   git switch --track origin/fix/devnet-smoke-readiness
   git rev-parse HEAD
   npm ci
   npm test
   npm run build
   npm run lint
   ```

   If the local branch already exists, use `git switch fix/devnet-smoke-readiness` and compare it against the reviewed remote head. On Windows PowerShell substitute `npm.cmd` for `npm`.

2. **Rehearse and preflight with reads.** Run `npm run test:funded` and `npm run test:funded-browser` against a loopback validator using the repository test setup. Check the dedicated endpoint’s genesis, finalized program identity, authority and trimmed hash. Compare the local artifact hash. Check deployment and trader balances, rents and an unsigned one-signature fee estimate. Verify the four public signer identities and permissions independently. Keep credential diagnostics redacted. This read-only command checks the secret endpoint without passing the URL in command arguments or printing it.

   ```bash
   node --input-type=module -e '
     try {
       const url = new URL(process.env.DEVNET_SMOKE_RPC_URL);
       if (url.protocol !== "https:" || url.username || url.password) throw new Error();
       const response = await fetch(url, {
         method: "POST",
         redirect: "error",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
         signal: AbortSignal.timeout(15000),
       });
       if (!response.ok) throw new Error();
       const { result } = await response.json();
       if (result !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error();
       console.log("Dedicated RPC verified as Devnet");
     } catch {
       console.error("Could not verify the dedicated Devnet RPC");
       process.exitCode = 1;
     }
   '
   ```
3. **Inspect prior attempts.** Locate the original persistent journal, if any, and retain it. Review prior smoke signatures and market accounts before planning any new attempt, including attempts from the old script. A missing journal for an interrupted run requires reconciliation using public signatures and account state. Record the approval scope, Git commit, public signer addresses, estimated top-ups and journal location.
4. **Stop for owner approval.** Present preflight evidence and wait for an explicit `CONTINUE` authorizing the Devnet smoke writes. If any identity, program hash, balance, journal or RPC check is unresolved, stop and report the blocker.
5. **After approval only, run one process** with the secure runtime inputs already injected.

   ```bash
   npm run devnet:smoke -- --execute
   ```

   This command can send transactions. It verifies the pins and binary, reconciles pending journal entries, tops up eligible wallets, creates the A/B/C/D market, simulates and submits two ten-share trades, waits for close, resolves A, settles the winner and loser claims, and withdraws eligible sponsor excess only after outstanding liability reaches zero. Expected gross winner payout is **0.1 Devnet SOL**, and the loser receives **zero payout**. Compare actual trade charges, fees, position rent, final balances and reserve separately.

6. **Recover carefully.** Reuse the same journal on restart. Inspect finalized status and block height for each pending signature. A missing, failed, expired, or indeterminate signature, elapsed close slot, mismatched exposure, or unexpected debit requires manual review. Preserve the journal even after an RPC error. Remove only a stale `.lock` directory after confirming the old process is gone. Never delete the journal to force a retry or start a fresh run against an uncertain prior transaction.
7. **Report evidence.** Provide the reviewed commit, public market address, public finalized signatures, fees and rent, trade charges, claim amounts, remaining liabilities, withdrawal and net payer cost. Report each unresolved or skipped step and retain the journal securely. A successful lifecycle does not authorize an upgrade or rollout.

## Before submission

1. **Preserve the completed smoke evidence.** Keep the journal with the release operator and use the public results as the funded demonstration evidence. Keep the credit-only demo and offline Practice flow available as the fallback.
2. **Verify hosted feeds on an approved Preview.** From an intended Vercel region if available, test the same-origin routes for fresh current prices and matching real opening and closing candles, then complete an actual five-minute settlement. Verify the normal Binance path and the Kraken fallback independently, plus stale or missing evidence and refund behavior. The existing project is on Hobby. No release-candidate deployment was found during the audit. Coordinate Preview access separately from production.
3. **Rehearse the judge flow and record evidence.** Show a weighted prediction, trade-driven implied odds, settlement and Portfolio P&L. Show funded fee and rent disclosure on a local validator or an approved Devnet run. Demonstrate the wallet-free offline flow on desktop and mobile. Capture a short demo and update the submission with verified results and the sponsor-resolution trust model.
4. **Review the drafts and pick one candidate.** Coordinate with both owners on PR #8 and PR #9, review compatibility with PRs #4–#7, and run the combined regression suite on any approved integration branch. Keep production and `combined-app` in place.
5. **Track follow-up scope separately.** Globally shared demo state, full hosted verification, product audit Phase 2, Stage 11 Phase 5, any oracle or collateral migration, and a real-value security and governance review all require separate decisions. There is no need to buy an oracle subscription to use the current Binance-based flow.

Devnet test SOL only. Keep PRs unmerged and the private repository, production deployment, program authority, and SOL collateral in place. A future Devnet deployment or program upgrade requires explicit `CONTINUE` from the collaborator under the [delegated approval](RELEASE_OPERATOR_TO_COLLABORATOR_AGENT.md). Mainnet and testnet remain out of scope. Production changes and paid subscriptions require a separate owner decision.
