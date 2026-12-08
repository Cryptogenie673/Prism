# Signer preflight checklist — Devnet smoke test

This is the next gate after the verified `DEVNET_SMOKE_RPC_URL` check. It is **read-only** until the owner explicitly replies `CONTINUE`. Do not run `npm run devnet:smoke -- --execute`, deploy, or upgrade before that.

## Where things stand

- Dedicated Helius Devnet RPC: verified on the owner's Windows PC in PowerShell and Node.js (`getGenesisHash` matched `EtWTRABZaYq6iMfeYKou166VU2xqa1wcaWoxPkrZBG`). Inject `DEVNET_SMOKE_RPC_URL` again in each new private session; it is process-scoped. Cloud egress to Helius is blocked.
- Payer: `10.221467225` Devnet SOL, above the `1.619653237` SOL zero-balance estimate.
- Pins: program `8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc`, authority `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw`, binary hash `eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4`, ProgramData `8kDbA52xVCdi7HQgvU8MyoDZk4PadvBis6usNiJZSLr9`.
- PR #8 (`428b4d7`) and PR #9 (`ba0d23a`) remain drafts. The README authority line was corrected to `DnqKbnXn…`.

## Steps for the Windows runner

1. **Stage the four signers.** In the private checkout, place `fuzzy-devnet-deploy.json` (original deployment identity), `smoke-sponsor.json`, `smoke-winner.json` and `smoke-loser.json` in the ignored `wallets/` directory. Restrict the directory and files to the operator account only. Never display private keys.
2. **Verify identities publicly.** Use `solana-keygen pubkey <file>` for each key. The deployer must equal `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw`; all four must be distinct. Compare the three smoke addresses with the operator's prior public-address records.
3. **If the three smoke keys are unrecoverable:** stop and obtain written owner approval to use fresh, distinct smoke identities. Record that decision and the three new **public** addresses in the repo. Preserve the original deployment identity — never replace it.
4. **Verify the artifact.** Copy the matching release binary to `target/deploy/fuzzy_markets.so` (or set `DEVNET_SMOKE_PROGRAM_BINARY`). Run `npm run devnet:program-hash -- <path>` and confirm the pinned hash. The artifact is gitignored.
5. **Preserve the journal.** Locate any prior `devnet-smoke-state.jsonl` from an earlier attempt. Keep it; set `DEVNET_SMOKE_JOURNAL_PATH` to a durable private location. Reconcile pending signatures with read-only lookups. Never delete the journal to force a retry.
6. **Refresh read-only estimates.** Recheck the payer and signer balances, rents (market 1,635,125; vault 432,600; position 620,575 lamports), and an unsigned one-signature fee. The four-outcome seed is 1,386,294,362 lamports.
7. **Confirm the deadline.** Record the exact submission-portal wording. The handoff records Tuesday, 8 December 2026, 4:00 p.m. ET (10:00 p.m. WAT).

## Stop condition

Do all of the above with the RPC secret injected only into the process that needs it, then report: four public signer addresses and match status, artifact hash, journal status, refreshed balances/fees, and the portal deadline. **Wait for explicit `CONTINUE`** before any transaction. Keep keys, seed phrases, RPC URLs and secret diagnostics out of Git, chat, screenshots, shell history and logs. Run `git status` and `git diff --cached` before any commit; keep PRs #8 and #9 as drafts.
