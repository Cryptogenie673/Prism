# Fuzzy Markets hackathon submission checklist

## Readiness decision

The virtual-credit demo at `039c9a6d88e3f15d786bcfff91f8d408ea84a785` is ready for submission preparation. No critical application defect surfaced in the verified scope. The existing Solana Devnet program and production deployment are outside the submission changes.

| Area | Evidence |
| --- | --- |
| Judge access | The owner opened the existing Vercel shareable link in Incognito without signing in. The token-bearing URL is kept outside the repository. |
| Preview | Vercel reports Ready for `dpl_GrrcPAuy3Qp2WiYEhJkLvZRyFMt2`. Funded transactions are disabled in this virtual-credit build. |
| Live markets | Fresh Binance and Kraken live data and exact five-minute candle boundaries were verified through the hosted API. Both locked venues selected SOL in the tracked window. Each test ledger spent 10 credits and received 23.72 credits once. |
| UI | Markets, Portfolio, Analysis, and wallet-free Practice passed desktop and mobile checks on the same source locally. The owner verified hosted access. The Cloud browser could not independently complete the hosted desktop and mobile walkthrough. |
| Candidate tests | Final review rerun passed 58 tests, lint, and build. Earlier candidate checks passed 11 local-validator tests and 8 Chromium tests. The build reported a bundle-size warning. |
| Funded evidence | The separate Solana Devnet smoke run has ten independently verified finalized transactions. Both positions were claimed, remaining liability was zero, and the vault retained rent. |

[Preview verification, hosted price data and screenshots](VERCEL_PREVIEW_039C9A6.md) · [Devnet smoke result](DEVNET_SMOKE_RESULT.md)

## Critical before submitting

- [ ] Confirm the exact deadline, timezone, eligibility and required fields in the organizer's portal. The team handoff records **Tuesday, December 8, 2026 at 4:00 p.m. ET / 10:00 p.m. WAT**. The portal wording remains unverified.
- [ ] Use the **tested shareable URL** in the organizer's intended demo field. Open that exact link in a fresh signed-out window immediately before submitting. Check its validity through judging if Vercel shows an expiry. Keep the token out of Git, screenshots, recordings, and team notes. The base URL in the repository is a deployment reference.
- [ ] Check whether judges need repository access. The Fuzzy Markets repository is private. Use an organizer-supported private review path if required. Any change to repository visibility or permissions needs an owner decision.
- [ ] Verify the submission preview points to the intended demo, repo and video. Have a project owner submit through the portal, then save the confirmation or submission ID.

## Demo and submission materials

- [ ] Run a quick hosted walkthrough in the signed-out window. Open Markets, place a small virtual-credit prediction, see the updated implied odds, and find the position in Portfolio. Open Analysis and confirm the estimates and risk labels. Repeat navigation and Practice on a phone.
- [ ] Record a short walkthrough. Show a weighted prediction, trade-driven odds, and the Portfolio result. If an exchange feed pauses or there is no time to wait for a new five-minute close, use **Practice (simulated)** for the interactive sequence and the recorded settlement evidence for the live result.
- [ ] Add the project name, team details, demo URL, code reference, and recording if requested by the portal. Use `039c9a6` or [candidate PR #11](https://github.com/fuzzy-markets/fuzzy-markets/pull/11) as the code reference. Include [the public Devnet smoke market](https://explorer.solana.com/address/G4yeEPv2L3M49viDKCGN3UtwG8G7xjGd7aXFc9TvhpmH?cluster=devnet) if an on-chain reference is requested.
- [ ] Describe the scope accurately. The public Preview uses virtual credits and browser-local positions. Practice is simulated. The funded prototype was tested separately with Devnet SOL, and the funded program uses sponsor-authorized resolution. Production and mainnet are outside the judging demo.

Suggested submission description:

> Fuzzy Markets lets users make weighted predictions across cryptocurrencies. Trades update LMSR-implied odds, and the live demo settles virtual-credit markets against exchange prices. The judging Preview includes wallet-free Practice, a Portfolio, and a Trading Helper. A separate Solana Devnet smoke test verified the SOL-funded market lifecycle through settlement and claims.
