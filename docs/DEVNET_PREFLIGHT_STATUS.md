# Devnet URL preflight status

Checked 5 December 2026 (Africa/Lagos), following the [collaborator’s agent instructions](COLLABORATOR_AGENT_MESSAGE.md) at `4b4732a`. The assigned URL task is to provision **`DEVNET_SMOKE_RPC_URL` in the private smoke runner** and verify the dedicated endpoint read-only. It is separate from configuring the five Vercel variables and does not require a new hosted application URL.

| Check | Result |
| --- | --- |
| Public Devnet chain verification | Finalized reads confirmed the [release pins](AGENT_HANDOFF.md#devnet-deployment-and-funding), executable loader, upgrade authority and trimmed binary hash. The payer held 10.221467225 Devnet SOL at slot `529839987`, compared with the 1.619653237 SOL zero-balance estimate for the smoke wallets. |
| Dedicated runner RPC | **Verified on the owner’s Windows PC.** On 5 December 2026 the owner reported that a read-only PowerShell `getGenesisHash` call to the dedicated Helius endpoint returned the pinned Devnet genesis, `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. Use that PC for the smoke test. Node.js inheritance and connectivity via `DEVNET_SMOKE_RPC_URL` still need the [Windows preflight](AGENT_HANDOFF.md#windows-runner-setup). Cloud egress to Helius remains blocked. |
| Vercel settings | All five required variable names are present for Production and Preview. Values were not retrieved. `VITE_DEVNET_RPC` is compiled into the browser bundle on a new Vite build. Use a separate restricted Devnet credential for that browser-facing value. |
| Hosted build | The [production alias](https://fuzzy-markets.vercel.app) points to the Ready `main` build at `a8eac32`. The newest Ready Preview is Stage 11 at `4f22795`. Both predate the settings. Vercel shows no `release-candidate` deployment. Cloud egress prevented a page-level check. Any verification of a hosted build with the new settings needs a separately approved Preview build of the intended revision. |
| Signer recovery | Pending. Use the original deployer and recover the sponsor, winner and loser from approved private custody. The collaborator’s note says the earlier backup contains the deploy and program keys only. If the three smoke keys are unrecoverable, obtain written owner approval before creating or using fresh, distinct smoke identities for this run. Preserve the original deployment identity. No recovery decision or new public addresses have been recorded. |
| Deadline | Awaiting portal confirmation. The collaborator’s note records Tuesday, 8 December 2026, 4:00 p.m. ET (10:00 p.m. WAT). Record the exact portal wording when the owner confirms it. |

## Next step

On the owner’s Windows PC, use the local secret manager or the [masked PowerShell setup](AGENT_HANDOFF.md#windows-runner-setup) to pass the HTTPS URL through the current process environment. Check the pinned genesis from Node.js before execution. Keep the runner credential separate from Vercel and share only the verification outcome.

Remaining smoke gates are to verify the original signer identities and private ACLs on Windows, match the local release binary to the pinned hash, reconcile any prior run and recover its persistent journal, refresh read-only balance and fee estimates, and obtain explicit `CONTINUE` authorizing Devnet writes. Keep PRs #8 and #9 as drafts. The successful PowerShell check was read-only.
