# Stage 10 Phase 4 security review

## Contract and transaction boundaries

| Area | Finding |
| --- | --- |
| Account validation | Anchor verifies account owners and discriminators. Canonical PDAs bind markets to sponsor and nonce, vaults to market, and positions to market and trader. Local tests reject cross-market substitution, forged signers and legacy accounts on funded instructions. |
| Authorization | The trader signs buys and claims. Claims go to the recorded trader. The sponsor signs resolution and surplus withdrawal to its own address. The sponsor can cancel an empty market early. Anyone can cancel an unresolved market at or after its deadline. |
| Arithmetic and pricing | Outward-rounded integer intervals enclose the LMSR exponential and logarithm. The contract charges between the mathematical ceiling and that ceiling plus two lamports, or rejects the quote. Parallel exposure shifts are exact. Trade quantity and per-outcome exposure are capped. Arithmetic checks protect payouts, deposits, debits, deadlines and the quote sequence. |
| Vault solvency | Before finalization, spendable collateral excludes rent and covers the larger of the maximum possible outcome payout and all paid purchase costs. The two terminal states are mutually exclusive. Once finalized, payouts and sponsor withdrawals must preserve all remaining liabilities and rent. Deficits fail closed. A direct top-up can restore coverage. |
| Payouts and refunds | The winning outcome pays 1,000 lamports per recorded exposure tick. Each 100%-weighted winning share pays 10,000,000 lamports. Cancelled markets refund recorded trade charges. Fees and position rent are separate. Writable locks and a permanent claim marker prevent duplicate payments, including zero-value claims. |
| Trade execution and locks | The contract checks sequence, on-chain expiry, trade maximum and market close. A competing buy can invalidate the quote even inside the cap. Failed writes roll back together. A landed failure can still incur a network fee. |
| Resolution time | New markets can close 1 to 7,776,000 slots after creation, approximately 36 days at 400 ms per slot. Wall-clock duration varies. The sponsor may resolve starting at close, up to but excluding close plus 216,000 slots. Permissionless expiry opens at that exact deadline. |
| Compatibility | Existing generated instructions, account layouts, discriminators and error codes are unchanged. The new duration error is appended. The cap applies only at creation. The earlier local Phase 1 funded layout would need a migration if that layout appeared on Devnet. |

Remaining risks include unilateral sponsor resolution, lost keys, ordering and quote spam, and extreme market price moves. There is no sell instruction, automatic expiry transaction, administrative force withdrawal, claim expiration or account reclamation. Participants rely on a cancellation transaction at expiry followed by their own claims. Transaction locks serialize competing writes but do not guarantee inclusion. Rehearse congestion and operational recovery before expanding access.

The funded UI shows separate purchase cost, network fees, position rent and the estimated total wallet debit. The cap applies to trade cost. Payouts are gross conditional proceeds by outcome. Price impact is a percentage-point movement in the LMSR implied price. The demo uses virtual credits and model-derived prices. Neither client uses its implied prices as cryptocurrency performance evidence. The funded client requires a loopback page, loopback RPC, matching local genesis and the hash of a genesis-loaded program. It trusts the local RPC and browser environment. Keep this gate active until a Devnet client change is explicitly approved and reviewed.

## Governance and cryptocurrency returns

For the hackathon MVP, use the existing sponsor only in an isolated test-SOL demonstration. Disclose the trust model. Publish the rules before trading and require two of three independent reviewers to approve the same canonical evidence before the sponsor signs. This policy is operational. The contract checks the sponsor signature and nonzero hash.

Use an enforceable 2-of-3 multisig for the next public test iteration, with resolution authority separate from sponsor funding and surplus custody. The current sponsor both pays the seed and signs resolution and surplus withdrawal. A generic multisig PDA must be rehearsed with the exact CPI, signing, fee and system-account constraints before using it in those roles. A dedicated resolution authority would require a versioned layout and compatibility review. A threshold reduces one-key compromise but leaves collusion and signer availability risks.

Signed oracle feeds are stronger if all assets have comparable coverage, currency, publication timestamps, confidence bounds and both validated observations. They introduce feed availability and methodology dependencies. A dispute window requires a proposed result, an adjudicator, and a claim/withdrawal lock until finality. These are follow-up options after the evidence policy is proven.

Publish the following rules for each performance market. The current account stores question, outcomes and slots, with no enforced relationship between observations and winner.

1. Fix asset IDs, venue and source, quote currency, fixed-point precision, start and end instants in UTC, interval, grace period and fallback rules before trading. Use one source and one currency across all assets and both observations. For example, Binance spot BTCUSDT and ETHUSDT would be compared in USDT.
2. Use fully closed candles whose normalized end-exclusive boundaries equal the published start and end instants. Record both source and collection timestamps. Slot deadlines govern transaction timing. The published UTC instants govern price observation even if resolution later executes at another time.
3. Validate strictly positive prices and parse to integers at the predeclared precision. Compute return as (ending price / starting price − 1) × 100. Compare returns by cross multiplication before rounding. Exact equality at the chosen precision among highest returns is a tie. Round only the displayed percentages.
4. Reject invalid mappings, stale data, missing candles or data beyond the grace period. Retry the original observation within the published period and log failures. A secondary source is for cross-checking unless the rules predeclare a comparable fallback. A top tie or unusable feed yields no winner. For a traded market, use permissionless cancellation at expiry.
5. Archive canonical evidence bytes, source identifiers, raw observations, timestamps, the exact comparison, reviewer approvals and SHA-256. Preserve the bytes and compare the hash with the stored commitment.

The partner’s Analysis engine uses live Binance and CoinGecko prices, with source fallback. USDT and USD are distinct quotes. Those feeds are contextual and have no settlement role. The Analysis engine and partner branch were preserved.

## Dependencies

The baseline npm audit reported 12 moderate package entries from three stream-json parsing advisories and a uuid buffer bounds advisory. Both affected paths were pulled in by Jayson 4.3.0 in Solana web3.js. The scoped Jayson 5.1.0 override removes those transitive packages from that path. The final clean install reported zero npm findings. The override crosses the upstream declared major range and requires Node 20 or later, within the existing Vite and TypeScript toolchain requirements. Run the browser and RPC regression suites after web3.js updates, and remove the override once upstream adopts a fixed dependency. [GHSA-528h-pc64-c93x](https://github.com/advisories/GHSA-528h-pc64-c93x) · [GHSA-hqr4-qq8f-hg3x](https://github.com/advisories/GHSA-hqr4-qq8f-hg3x) · [GHSA-mjw6-4jj6-33hc](https://github.com/advisories/GHSA-mjw6-4jj6-33hc) · [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq)

- curve25519-dalek 4.1.3 has an affected nightly AVX-512 arithmetic backend. The release workflow uses stable host Rust and the crate is absent from the SBF build graph. A general fix needs a Solana-compatible upgrade to 5.1.0 or later. Recheck the graph and toolchain after updates. [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620)
- bincode 1.3.3 is unmaintained, with no fixed release. Replacing it requires an upstream compatibility and serialization review. [RUSTSEC-2025-0141](https://rustsec.org/advisories/RUSTSEC-2025-0141)

## Verification

Formatting, strict Clippy, SBF build, generated IDL comparison, frontend build and ESLint passed. The clean-install matrix passed 14 Rust tests, 13 TypeScript tests, 10 local-validator tests, and 4 Chromium wallet-fixture tests. The new deterministic test covers 5,184 sequential trade attempts on two-, three-, and four-outcome books, with all winning liabilities and refunds reconciled across multiple claim orders. The local concurrency test confirmed one of two same-sequence transactions commits and the other reverts its position creation. The validator also exercised stale and expired quotes, early and overdue cancellation, insolvent fixtures, competing claims and complete settlement with rent preserved.

## Vercel production gate

GitHub showed both PRs conflict-free against their bases and their Vercel checks passing. Vercel was outside the Cloud environment’s enforced network allowlist, and GitHub returned HTTP 403 for deployment metadata. Checks do not establish branch tracking or production domain assignment.

A Vercel administrator must verify the project’s Production environment **Branch Tracking** (also labeled **Production Branch**), the active domain assignment to the expected combined-app deployment SHA, and Git/Deploy Hooks and automation. Verify a Preview-only deployment leaves that production assignment untouched. The intended setting is Production Branch = combined-app, with no automation assigning main or feature deployments to the production domain. If settings differ, the proposed change is to set Production Branch to combined-app and disable or retarget production hooks watching main, subject to explicit approval. Record the current production deployment ID first. A separate explicitly approved alternative is root vercel.json with {"git":{"deploymentEnabled":{"main":false}}} if the owner wants to prevent Git deployments from main entirely and confirms its effect on this project. Neither setting was changed.

After the gate is verified, merge PR #4 and check the production alias. Retarget PR #5 to main if necessary, check actual merge conflicts and rerun required checks. Merge #5 and verify the alias again. Then retarget and rerun checks for Phase 4. [Vercel Git deployments](https://vercel.com/docs/git) · [Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration)
