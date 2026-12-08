# Devnet URL preflight status

Checked 5 December 2026 (Africa/Lagos), following the [collaborator’s agent instructions](COLLABORATOR_AGENT_MESSAGE.md) at `4b4732a`. The assigned URL task is to provision **`DEVNET_SMOKE_RPC_URL` in the private smoke runner** and verify the dedicated endpoint read-only. It is separate from configuring the five Vercel variables and does not require a new hosted application URL.

| Check | Result |
| --- | --- |
| Public Devnet chain verification | Finalized reads confirmed the [release pins](AGENT_HANDOFF.md#devnet-deployment-and-funding), executable loader, upgrade authority and trimmed binary hash. The payer held 10.221467225 Devnet SOL at slot `529839987`, compared with the 1.619653237 SOL zero-balance estimate for the smoke wallets. |
| Dedicated runner RPC | **Windows is verified for smoke-runner RPC connectivity.** On 5 December 2026 the owner reported successful read-only `getGenesisHash` checks against the dedicated Helius endpoint in PowerShell and in Node.js using `DEVNET_SMOKE_RPC_URL`. The Node.js probe matched the pinned Devnet genesis, `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, and reported `Dedicated RPC verified as Devnet`. Cloud egress to Helius remains blocked. |
| Vercel settings | All five required variable names are present for Production and Preview. Values were not retrieved. `VITE_DEVNET_RPC` is compiled into the browser bundle on a new Vite build. Use a separate restricted Devnet credential for that browser-facing value. |
| Hosted build | The [production alias](https://fuzzy-markets.vercel.app) points to the Ready `main` build at `a8eac32`. The newest Ready Preview is Stage 11 at `4f22795`. Both predate the settings. Vercel shows no `release-candidate` deployment. Cloud egress prevented a page-level check. Any verification of a hosted build with the new settings needs a separately approved Preview build of the intended revision. |
| Signers and smoke lifecycle | Complete. The release operator preserved the original deployer and used three fresh distinct smoke identities with owner approval. Public identities, signatures, and independent reconciliation are in the [smoke result](DEVNET_SMOKE_RESULT.md). |
| Deadline | Awaiting portal confirmation. The collaborator’s note records Tuesday, 8 December 2026, 4:00 p.m. ET (10:00 p.m. WAT). Record the exact portal wording when the owner confirms it. |

## Next step

Preserve the completed journal. The verified Windows PC remains available for future approved operations. In a new session, use the local secret manager or the [masked PowerShell setup](AGENT_HANDOFF.md#windows-runner-setup) to inject `DEVNET_SMOKE_RPC_URL` into the current process. Keep the runner credential separate from Vercel and share only the verification outcome.

The approved virtual-credit Preview and hosted feed checks are complete. The remaining submission gates are in the [hackathon checklist](HACKATHON_SUBMISSION_CHECKLIST.md). Any Devnet deployment or program upgrade still requires separate explicit approval. Keep PRs #8 and #9 as drafts. Independent reconciliation was read-only.
