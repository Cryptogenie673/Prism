# Fuzzy Markets

Fuzzy Markets is a Solana hackathon prototype for multi-outcome predictions with independent weights of 0–100% per outcome. For example, a position can have 100% SOL and 60% ETH exposure. If ETH wins, that position earns 60% of the full payout per share times the quantity. The React demo uses virtual credits and local positions.

## Program and account compatibility

The existing unfunded Devnet program uses ID `83xZCXAXJKtXsXgqDu3cfFxBnNr9tg1SGJDfCHFsftkq`. The legacy `Market` and `Position` layouts and their create, record, and resolve instructions remain supported. The checked-in IDL is generated from the repository source and includes the local funded interface. Legacy positions carry no funded entitlement.

Stage 10 uses separate `FundedMarket`, `FundedPosition`, and per-market `MarketVault` PDAs. Phases 1 and 2 were built and exercised locally. Phase 2 extends the undeployed Phase 1 funded layouts with payment ledgers and settlement fields. Existing Phase 1 test fixtures need to be recreated with the new layout. A finalized Devnet RPC scan at slot 528980612 returned zero accounts for all three funded discriminators. The scan is a point-in-time result.

## Funded markets

- Phase 1 adds SOL seed deposits, integer LMSR quotes, and weighted buys with maximum cost, slot expiry, and market sequence checks. The model uses 100 shares of liquidity and a full payout of 10,000,000 lamports per share. One exposure tick pays 1,000 lamports. A buy is capped at 1,000 shares, and each market outcome is capped at 100,000 shares of exposure.
- The rent-excluded seed minimum is the conservative ceiling of `b × ln(number of outcomes) × payout per share`. It is 1,386,294,362 lamports for four outcomes. The program checks that spendable collateral covers the larger of the maximum outcome liability and the sum of recorded purchase payments until finalization.
- Phase 2 allows the sponsor to resolve from the close slot up to, but excluding, the resolution deadline 216,000 slots later. Resolution records a winner and a nonzero evidence hash. The program stores the evidence commitment as supplied, and the sponsor remains trusted to report the outcome accurately.
- The sponsor can cancel an empty market early. Anyone can cancel an unresolved market at or after its deadline. Participants reclaim the exact lamports they paid into a cancelled vault. Transaction fees and position rent are separate.
- After resolution or cancellation, a trader may claim once. The sponsor may withdraw only the rent-excluded excess over all unpaid entitlements. Accounts and claim markers remain allocated, with no claim expiry.

The demo frontend still uses virtual credits. Phase 3 adds a separate funded UI driven by the generated IDL. It provides market creation, on-chain quotes and buys, wallet and transaction status, funded positions, resolution, cancellation, claims, and sponsor surplus. Funded mode is disabled on public previews and against Devnet. It requires a loopback page, a loopback RPC endpoint, the expected local genesis hash, and a verified genesis-loaded SBF binary SHA-256. All transaction testing uses local fixture SOL.

The sponsor is trusted to report the winning outcome. The program stores an evidence hash without authenticating the evidence. Funded Devnet compatibility and a separately approved rollout remain pending.

## Phase 4 security and readiness

Phase 4 is stacked on the funded frontend while the production merge gate is pending. New funded markets have a maximum trading duration of 7,776,000 slots. Existing legacy and funded layouts are unchanged. Adversarial coverage includes concurrent same-sequence purchases, atomic rollback, and randomized trading through extreme exposure and settlement states.

Read the [security and governance review](docs/STAGE_10_SECURITY.md) and the [Devnet readiness and rollback runbook](docs/DEVNET_RUNBOOK.md). A second finalized Devnet inventory found zero funded markets, positions and vaults and one legacy market and position. The active binary and authority were read from ProgramData. An unsigned simulation confirmed that the deployed program does not recognize the funded quote instruction. Authority control and a funded rollout still require separate verification and approval. The funded UI remains local-only.
