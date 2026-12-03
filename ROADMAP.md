# Roadmap

## Completed

- Built the virtual-credit demo with standard and custom predictions, LMSR pricing, portfolio views, and wallet connectivity. Preserved the original unfunded Devnet program and account layouts.
- Added the local Anchor workspace, stable host toolchain, generated IDL checks, frontend and Rust checks, and local-validator integration tests.
- Stage 10 Phase 1 added isolated SOL vaults, seed collateral, bounded integer LMSR, and weighted buys with maximum cost, expiry, and market sequence protection.
- Stage 10 Phase 2 added sponsor-authorized resolution, deadline-based cancellation, exact-cost refunds, standard and weighted payouts, one-time claims, and sponsor-only withdrawals constrained by outstanding liabilities. Local tests exercise both terminal states, concurrency, account substitution, undercollateralized fixtures, and rent preservation.

## Next

1. Review the Phase 2 PR. Independently verify arithmetic, account constraints, evidence commitments, solvency, and the tested compute budget. Resolve or explicitly accept the outstanding dependency advisories.
2. Review outcome governance and fund liveness. The sponsor currently controls resolution and can decline to resolve, in which case expiry provides a refund path. Define evidence review and escalation before any rollout.
3. Integrate the funded account and transaction flows into the frontend. Keep demo credits separate from SOL. Show quote bounds, fees and rent, close and resolution deadlines, settlement evidence, and claim status.
4. Establish version and migration policy for future funded layouts. The Phase 1 layout was used for local testing and has no deployed migration procedure in this change.
5. Obtain separate owner approval for a Devnet-only rollout and rehearsal with test SOL. Keep Devnet and mainnet deployments out of the implementation and review workflow.
