# Roadmap

## Completed

- Built the virtual-credit demo with standard and custom predictions, LMSR pricing, portfolio views, and wallet connectivity. Preserved the original unfunded Devnet program and account layouts.
- Added the local Anchor workspace, stable host toolchain, generated IDL checks, frontend and Rust checks, and local-validator integration tests.
- Stage 10 Phase 1 added isolated SOL vaults, seed collateral, bounded integer LMSR, and weighted buys with maximum cost, expiry, and market sequence protection.
- Stage 10 Phase 2 added sponsor-authorized resolution, deadline-based cancellation, exact-cost refunds, standard and weighted payouts, one-time claims, and sponsor-only withdrawals constrained by outstanding liabilities. Local tests exercise both terminal states, concurrency, account substitution, undercollateralized fixtures, and rent preservation.

- Stage 10 Phase 3 connects the separate funded frontend to an explicitly pinned local validator. It retains the demo, adds live funded account reads and transaction states, and gates signing and submission against the configured local genesis hash and program binary.

## Next

1. Integrate the reviewed Phase 2 and Phase 3 pull requests after confirming the merge will not promote a Vercel production deployment. Resolve or explicitly accept the remaining dependency advisories.
2. Review outcome governance and fund liveness. The sponsor currently controls resolution and can decline to resolve, in which case expiry provides a refund path. Define evidence review and escalation before any rollout.
3. Review funded UX with real wallet software against a local validator. Add a controlled Devnet compatibility and end-to-end rehearsal only under separate approval. Keep the demo available throughout.
4. Establish version and migration policy for future funded layouts. The Phase 1 layout was used for local testing and has no deployed migration procedure in this change.
5. Obtain separate owner approval for a Devnet-only rollout and rehearsal with test SOL. Keep Devnet and mainnet deployments out of the implementation and review workflow.

## Phase 4 review and rollout gates

- Review [Stage 10 security, dependency and governance findings](docs/STAGE_10_SECURITY.md) with the team. Rehearse the proposed independent review policy for performance evidence. Keep on-chain governance changes in a later, versioned proposal.
- Verify the production domain is pinned to the expected combined-app deployment through the Vercel project settings and then merge Phases 2, 3 and 4 in order.
- Complete the actual-wallet rehearsal, approval, reproducible artifact review, authority proof, finalized inventory, and rollback exercises in the [Devnet readiness runbook](docs/DEVNET_RUNBOOK.md). Funded activation remains gated.
