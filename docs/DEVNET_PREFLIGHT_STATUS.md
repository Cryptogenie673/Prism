# Devnet URL preflight status

Checked 5 December 2026 (Africa/Lagos), following the [collaborator’s agent instructions](COLLABORATOR_AGENT_MESSAGE.md) at `4b4732a`. The assigned URL task is to provision **`DEVNET_SMOKE_RPC_URL` in the private smoke runner** and verify the dedicated endpoint read-only. It is separate from configuring the five Vercel variables and does not require a new hosted application URL.

| Check | Result |
| --- | --- |
| Public Devnet chain verification | Finalized reads confirmed the [release pins](AGENT_HANDOFF.md#devnet-deployment-and-funding), executable loader, upgrade authority and trimmed binary hash. The payer held 10.221467225 Devnet SOL at slot `529839987`, compared with the 1.619653237 SOL zero-balance estimate for the smoke wallets. |
| Dedicated runner RPC | The owner created the Helius endpoint. `DEVNET_SMOKE_RPC_URL` is absent from the audited runner. Verify the endpoint privately with the read-only genesis check in the [smoke procedure](AGENT_HANDOFF.md#resume-the-devnet-smoke-test) after provisioning it. The audited Cloud network permits the public Solana Devnet RPC and does not allow the Helius hostname. |
| Vercel settings | All five required variable names are present for Production and Preview. Values were not retrieved. `VITE_DEVNET_RPC` is compiled into the browser bundle on a new Vite build. Use a separate restricted Devnet credential for that browser-facing value. |
| Hosted build | The [production alias](https://fuzzy-markets.vercel.app) points to the Ready `main` build at `a8eac32`. The newest Ready Preview is Stage 11 at `4f22795`. Both predate the settings. Vercel shows no `release-candidate` deployment. Cloud egress prevented a page-level check. Any verification of a hosted build with the new settings needs a separately approved Preview build of the intended revision. |
| Signer recovery | Pending. Use the original deployer and recover the sponsor, winner and loser from approved private custody. The collaborator’s note says the earlier backup contains the deploy and program keys only. If the three smoke keys are unrecoverable, obtain written owner approval before creating or using fresh, distinct smoke identities for this run. Preserve the original deployment identity. No recovery decision or new public addresses have been recorded. |
| Deadline | Awaiting portal confirmation. The collaborator’s note records Tuesday, 8 December 2026, 4:00 p.m. ET (10:00 p.m. WAT). Record the exact portal wording when the owner confirms it. |

## Next step

The owner should inject the HTTPS URL from [Helius](https://dashboard.helius.dev/) through the chosen runner’s secret manager, separately from Vercel. Use a trusted machine with access to Helius, or allow the exact Devnet hostname in the selected Cloud environment. Mount the original keypair files privately and derive only public addresses for comparison. Share the portal deadline in plain text.

Once the runner can reach Helius, verify `getGenesisHash` against the Devnet pin and report only the success or failure. Confirm the original signer identities, or record the owner-authorized recovery and only the new public addresses. Keep PRs #8 and #9 as drafts. Wait for explicit `CONTINUE` authorizing Devnet writes. This check did not run the smoke lifecycle, broadcast transactions, or trigger a deployment.
