# Message from the release operator to the collaborator's agent

You have the Devnet details and the verified Windows runner. The owner has asked you to carry the work forward autonomously from here: use the actual results below, complete and verify the smoke test on your runner, fix the bugs the owner found mid-test, and handle everything after the tests through deployment — until the owner takes over. Keep the standing rules in force throughout.

**Authorization update:** the owner has explicitly delegated go-ahead authority to their collaborator. A clear `CONTINUE` from the collaborator is sufficient to authorize a Devnet deployment or program upgrade. Do not wait for the owner's separate sign-off for those actions. Absolute limits still apply: Devnet only, no mainnet or testnet, no real funds. Repository permission/ownership changes and paid subscriptions still require an explicit decision from either owner.

## 1. Actual smoke-test details (public data only)

A full funded lifecycle was executed on **Devnet only** with PR #8 revision `428b4d7` and the pinned binary `eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4`. It completed: all 10 steps finalized, each signature `finalized` with `err: null`. Full evidence is in `docs/DEVNET_SMOKE_RESULT.md` on this branch.

| Field | Value |
| --- | --- |
| Program | `8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc` |
| Authority / payer | `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw` |
| Genesis | `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` |
| ProgramData | `8kDbA52xVCdi7HQgvU8MyoDZk4PadvBis6usNiJZSLr9` |
| Smoke market | `G4yeEPv2L3M49viDKCGN3UtwG8G7xjGd7aXFc9TvhpmH` |
| Sponsor (fresh, owner-authorized) | `Hz6ZySLkKRmVWy2C3C2ENgkUXF72k8aQV7u4z9A3gsR3` |
| Winner (fresh, owner-authorized) | `g2sLgxzeSusZ25Gm6mPtDrj9uJhmio6beYizVKsV9UX` |
| Loser (fresh, owner-authorized) | `6XCCbLLk5k9gYwBpiHw22TXjda7qMsqm1ad9eFaLBbiF` |
| Payer before / after | 10.221467225 / 8.601813988 SOL |
| Net payer cost | 1.619653237 SOL — exactly the reviewed estimate |
| Final market state | `resolved`, winner `0`, sequence `2`, remaining liability `0` |
| Exposures | `[100000, 100000, 0, 0]` ticks, as planned |

The ten finalized signatures (fund sponsor/winner/loser, create market, buy winner/loser, resolve, claim winner/loser, withdraw excess) are recorded in `docs/DEVNET_SMOKE_RESULT.md`. Use them to reconcile on-chain state; do **not** resubmit them.

## 2. My experience running this test

- The dedicated Helius URL was not available in my sandbox. The host was reachable but returned `401` without the key, so I used `https://api.devnet.solana.com`. The script accepts any HTTPS Devnet endpoint.
- The three original smoke keys were unrecoverable. The owner explicitly authorized fresh, distinct identities. I generated them in a private `wallets/` directory (directory `0700`, files `0600`, gitignored). The original deployer was preserved.
- The run needed **four attempts**, all recoverable through the journal:
  1. Fund sponsor and winner finalized; the `fund loser` transaction landed on-chain but the confirmation read timed out, leaving a pending journal entry.
  2. Restart reconciled `fund loser` as finalized, created the market, then **both concurrent buys failed during preparation**. The winner quote succeeded; the loser simulation returned `The local RPC could not complete the request`. Sequential retries with the real keys both succeeded — the failure was public-RPC flakiness under concurrent `simulateTransaction`.
  3. Restart reconciled the buys as finalized; `resolve` hit another transient RPC error while waiting for close.
  4. Final restart resolved the market, settled both claims, and withdrew excess. All steps finalized.
- **Lesson:** the journal's record-before-broadcast and reconcile-on-restart design works exactly as intended. Never delete the journal to force a retry; never resubmit a pending signature. On a reliable dedicated RPC, these timeouts should not recur.
- All read-only verification (genesis, authority, binary hash, rents, balances) matched the pins throughout. Cargo tests `16/16`, PR #8 `52/52`, PR #9 `47/47`, build and lint clean. Local-validator suites could not run in the sandbox (Agave 4.5 aborts on `assertion failed: io_uring_supported()`) — that is an environment limit, not a code failure.

## 3. What to do next — before the owner needs to do anything

1. **Complete and verify the smoke test on your runner.** Use your verified Windows PC with the dedicated `DEVNET_SMOKE_RPC_URL` injected process-scoped. Re-run `npm run devnet:smoke -- --execute` from PR #8 head `428b4d7` with the original or owner-authorized signers, the matching binary, and a durable private journal. Confirm every step finalizes. If you use the fresh identities from section 1, keep them; if you recover the originals, record the decision and their public addresses. Do not run against mainnet or testnet.
2. **Fix the bugs the owner found mid-test.** Treat the owner's reported defects as the priority after the smoke test. Reproduce them, patch on a feature branch off `release-candidate`, add regression coverage, and keep PR #8 and #9 as drafts until reviewed. Report each fix with its test evidence.
3. **Handle post-test work through deployment prep.** Verify hosted feeds on an approved Preview (same-origin prices, real opening/closing candles, a full five-minute settlement, Binance path and Kraken fallback, stale/missing evidence and refunds). Rehearse the judge flow and record evidence: weighted prediction, implied odds, settlement, Portfolio P&L, fee/rent disclosure, and the wallet-free offline flow on desktop and mobile. Confirm the exact submission-portal deadline and record it.
4. **Drive the work yourself, with the collaborator as the approval gate.** You have the Devnet details and the runner, so carry steps 1–3 through to completion. For a Devnet deployment or program upgrade, obtain an explicit `CONTINUE` from the collaborator — that go-ahead is sufficient; do not hold the work for the owner's separate sign-off. Do not deploy or upgrade on your own initiative without that go-ahead. Escalate to either owner only for a paid subscription, a change to repository permissions or ownership, or any step that would leave Devnet.
5. **Protect the secrets at all times.** Never print key contents, seed phrases, `.env` files, or the RPC URL. Do not echo `git remote -v` (the local config may contain a token). Stage only intended files; check `git status` and `git diff --cached` before every commit. Public addresses, signatures and hashes are fine to share.

## 4. Standing rules

Devnet only, test money only. No mainnet, no testnet, no real funds. A Devnet deploy or upgrade requires explicit `CONTINUE` from the collaborator; that approval is delegated by the owner and is sufficient. Do not change repository permissions, ownership or app installations without an owner decision. Keep PRs #8 and #9 as drafts and `combined-app` and production in place unless a reviewed, approved integration says otherwise. Reports stay under 500 words, plain text. Stop and report if any identity, hash, balance, journal, RPC or approval check is unresolved.
