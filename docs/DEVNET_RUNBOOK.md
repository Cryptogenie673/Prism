# Funded markets Devnet readiness and rollback

These instructions describe a future owner-approved Devnet rollout. The Phase 4 implementation uses a local validator and read-only Devnet RPC.

## Finalized Devnet evidence

| Field | Observation |
| --- | --- |
| Genesis hash | EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG |
| Upgradeable program | 8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc |
| ProgramData PDA | 8BAGpenDEbv111j56Kbos1zHC2eun7AuKtXFJTCTk2fx |
| Program read | Slot 528987211 |
| Last program deployment | Slot 528541714 |
| Upgrade authority public key | Cth38YNaxab4e1ozgqch8yPvjTssFVD6YhfLMrB93ddV |
| Byte area after the 45-byte ProgramData header | 189,824 bytes including padding, SHA-256 888f7d542d361e803ad11957ed27160f45e178b2db26394bb00aea5af2260c7f |
| Funded discriminator counts | FundedMarket 0, FundedPosition 0, MarketVault 0, at slots 528987214–528987217 |
| Legacy discriminator counts | Market 1 and Position 1, at slots 528987216–528987217 |

The snapshot confirms the account inventory at those finalized slots. A follow-up read at slots 528989944–528989945 verified that the program-owned legacy market and position are 427 and 88 bytes, respectively, as expected. Finalized unsigned simulation at slot 528990019 returned Anchor error 101 (`InstructionFallbackNotFound`) for `quote_funded_buy`. The existing Devnet program is incompatible with the funded client. The simulation sent no transaction. The ProgramData public key identifies the upgrade authority, and custody still needs an independent proof. No Phase 1 funded migration is indicated by this inventory. Repeat all account queries before release and treat incomplete scans as unknown.

## Rehearse using actual wallet software

No Solana wallet extension was installed and the managed environment excluded wallet distribution hosts. The browser suite uses a test Wallet Standard adapter. Run the manual procedure with an official wallet version that supports a custom HTTP loopback Solana RPC and legacy transaction signing. If its custom RPC setup rejects loopback, choose a local-validator-capable wallet and repeat. Use isolated browser profiles and throwaway keys. Keep the wallet on the explicit local endpoint throughout.

1. Start from the reviewed repository commit with the pinned Anchor and Agave tools. Install dependencies, build the candidate and start a fresh validator.

   ```bash
   npm ci
   cargo build-sbf -- --locked
   rehearsal_dir="$(mktemp -d)"
   chmod 700 "$rehearsal_dir"
   solana-keygen new --no-bip39-passphrase --silent -o "$rehearsal_dir/sponsor.json"
   solana-keygen new --no-bip39-passphrase --silent -o "$rehearsal_dir/trader.json"
   printf 'Rehearsal directory: %s\n' "$rehearsal_dir"
   solana-test-validator --ledger "$rehearsal_dir/ledger" --bind-address 127.0.0.1 \
     --rpc-port 8899 --gossip-port 8901 --faucet-port 9900 \
     --bpf-program 8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc target/deploy/fuzzy_markets.so
   ```

2. In another terminal set `rehearsal_dir` to the printed directory. Fund the throwaway wallet addresses from the local faucet. Configure the same custom RPC in the wallet. Import only the generated throwaway keys through the wallet's local import flow using its supported format. Confirm the imported public addresses match the CLI and the selected network shows the local test balance.

   ```bash
   local_rpc=http://127.0.0.1:8899
   solana airdrop 10 "$(solana-keygen pubkey "$rehearsal_dir/sponsor.json")" --url "$local_rpc"
   solana airdrop 10 "$(solana-keygen pubkey "$rehearsal_dir/trader.json")" --url "$local_rpc"
   VITE_FUNDED_LOCAL_RPC="$local_rpc" \
   VITE_FUNDED_LOCAL_GENESIS="$(solana genesis-hash --url "$local_rpc")" \
   VITE_FUNDED_LOCAL_PROGRAM_SHA256="$(sha256sum target/deploy/fuzzy_markets.so | cut -d' ' -f1)" \
   npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
   ```

3. Open http://127.0.0.1:5173 in the isolated profiles. Connect the sponsor in Funded mode, create a two-outcome market called A/B with a 0.7 SOL seed and 400-slot duration. Compare payer, program address, seed, rent and fee with the wallet preview. Check each recorded signature with `solana confirm -v SIGNATURE --url "$local_rpc"`.
4. As trader, quote one standard A share and reject the signature prompt. Check the portfolio and vault remain unchanged. Requote and buy. Open two tabs to obtain the same market sequence, then buy one share with 100% A and 60% B in one tab. Confirm the other requires a fresh quote. Compare gross payouts, price impact, max trade cost and estimated total debit. Switch accounts before approving a quote and verify the active payer is checked.
5. Verify resolution is unavailable to the trader and before close to the sponsor. After close, use the sponsor to resolve A with the SHA-256 of a local rehearsal evidence file. Claim as trader and reconcile 0.02 SOL in gross payout for the two A exposures. Verify there is no second claim and any sponsor withdrawal preserves rent and outstanding liabilities.
6. Create and cancel an empty market as sponsor. For a populated expiry fixture, run `npm run test:funded` and `npm run test:funded-browser`. The browser fixture uses the test adapter. A populated market can be rehearsed manually by leaving it unresolved through close plus 216,000 slots and then cancelling from the trader account. Check its refund matches recorded trade charges and excludes fees and rent. Stop and restart the same validator ledger to check RPC failure and recovery. Verify an unconfigured app still offers the demo and disables funded mode.

## Release candidate smoke test

Run this lifecycle only after the owner explicitly approves Devnet writes. It uses the already deployed program. Use the release binary at the ignored `target/deploy/fuzzy_markets.so` or set `DEVNET_SMOKE_PROGRAM_BINARY` to its path. The script checks the pinned binary hash, Devnet genesis, program ID and upgrade authority before submitting.

Set `DEVNET_SMOKE_RPC_URL` through the secure runtime environment. Keep it out of shell history, commits and logs. Mount the original `fuzzy-devnet-deploy.json`, `smoke-sponsor.json`, `smoke-winner.json`, and `smoke-loser.json` as owner-only files in the ignored `wallets/` directory or set `DEVNET_SMOKE_WALLET_DIR` to a private directory. The deployment wallet must match the pinned authority. On Windows, restrict the directory and file ACLs to the operator.

After approval, the explicit command is `npm run devnet:smoke -- --execute`. It calculates top-ups from existing balances, the four-outcome seed, account rents and the current fee for one signature. It reserves 0.02 SOL for the sponsor and 0.005 SOL for each trader over the required budget. Each trade covers up to 0.1 SOL for ten shares, with the submitted cap bounded by the actual quote plus the standard slippage allowance. The market closes 240 slots after scheduling, within the contract’s supported window. Resolution waits for the recorded close and checks that the only buys were the two planned by the smoke test.

Use the same journal on every restart. By default it is `wallets/devnet-smoke-state.jsonl`. For a read-only wallet mount, set `DEVNET_SMOKE_JOURNAL_PATH` to an ignored, writable, persistent location. Before broadcast, the script flushes the public signature to disk. A resumed run checks existing signatures through the RPC. If a signature is missing, expired without evidence, or failed, the script stops for manual recovery. Keep the journal even if the RPC reports an error. If a crash leaves a `.lock` directory, confirm the old process has exited before removing only the lock directory.

## Checklist before Devnet deployment

- [ ] Verify Vercel branch tracking, production domain assignment and hooks. Merge Phases 2 through 4 in order and require all checks on the final release commit.
- [ ] Obtain explicit approval for the Devnet ID, release commit, SBF SHA-256, fee payer, activation scope and rollback operators. Restrict fees and tests to Devnet test SOL. Keep the combined-app website in place.
- [ ] Complete real-wallet rehearsal and independent security and economic review. Remediate or explicitly accept remaining dependency and governance risks. Agree on market rules, reviewer quorum, collateral and volume caps, and evidence failure handling.
- [ ] Pin Agave, Anchor, Rust and lockfiles. Run formatting, lint, SBF build, IDL regeneration, and all unit, browser and validator tests. Archive release build logs, toolchain versions and SBF and IDL hashes.
- [ ] Requery finalized Devnet genesis, executable owner and ProgramData, slot, allocation, authority, RPC health and legacy/funded accounts. Archive exact pre-upgrade bytes and hash. Use the read-only command `solana program dump PROGRAM_ID rollback.so --url https://api.devnet.solana.com --commitment finalized` or read the ProgramData bytes through RPC without a signer. Compare the dump with finalized ProgramData, account for loader padding and rehearse restoring it on a local validator.
- [ ] Require proof of the recorded upgrade authority's control with an expiring, off-chain challenge that binds network, program ID, candidate hash and the approval ticket. For a multisig, verify the configured quorum and compatible loader workflow. Verify the fee payer and adequate Devnet test SOL for deployment and any account expansion.
- [ ] If funded accounts appear, identify actual layouts and inventory each vault, rent reserve and unpaid entitlement. Block on unknown layouts, incomplete scans, or incompatible liabilities. Rehearse a separate compatible migration or recovery if required.
- [ ] Review an explicitly approved Devnet client with authenticated program identity and an allowlisted endpoint. Keep the current local gate in place until that change is ready. Define a frontend pause and independent path to submit valid claims or refunds.
- [ ] Agree on rollback triggers. Stop on wrong identity, legacy regression, unexpected debit, authorization failure, reserve mismatch or indeterminate RPC response. Assign monitors for rejected trades, overdue resolution, refunds and unpaid entitlements.

## Upgrade procedure after approval

1. Pause funded onboarding. Recheck finalized authority and candidate and rollback hashes immediately before the release window. Verify the signer and fee payer without exposing key material.
2. After explicit execution approval, a direct signer can use `solana program deploy --url https://api.devnet.solana.com --program-id PROGRAM_ID --upgrade-authority AUTHORITY_SIGNER --fee-payer DEVNET_FEE_PAYER CANDIDATE.so`. A multisig uses its approved loader workflow. Preserve the upgrade authority. Record transaction and buffer addresses. On interruption, inspect the finalized buffer, executable and authority before an approved retry.
3. Wait for finality. Verify executable, ProgramData slot, unchanged authority and candidate bytes under the loader's padding convention. Decode the legacy accounts and simulate eligible legacy and funded instructions. Keep funded writes gated until the owner approves a bounded canary lifecycle on Devnet test SOL. Track fee, rent, every vault delta and payout.
4. Monitor and reconcile both open liabilities and final reserves. Validate the cancellation and refund path before inviting participants. Publish the approved program hash and operator contact to the approved Devnet test group.

## Rollback decision

1. Pause new activity in the UI and alert the operators. The frontend pause does not stop direct program calls. Inventory the finalized vault balance, rent and unpaid claims. Preserve a path for safe payouts while the program is sound.
2. Restore the archived binary only when the finalized inventory and compatibility rehearsal show it can preserve every live obligation. Use the authorized upgrade procedure, then verify the restored hash, authority, legacy and funded decoding and canary results.
3. If the old binary cannot process live funded accounts, keep onboarding paused and use a tested forward-recovery build or an audited migration for existing liabilities. Reconcile all finalized state before reopening. An older program that cannot process funded payouts would strand funds.
