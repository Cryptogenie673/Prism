# Message to collaborator's agent — paste this

You are relaying this to the owner (my collaborator). Give him the short, easy checklist below and do the rest yourself. Do **not** run the Devnet smoke test, deploy, or upgrade. Wait for my explicit `CONTINUE` after the commit.

## Easy steps for the owner

**1. Set `DEVNET_SMOKE_RPC_URL` (the dedicated Devnet RPC)**
- Log in to your Helius dashboard → API Keys → copy the **Devnet** HTTPS endpoint.
  It looks like `https://devnet.helius-rpc.com/?api-key=…`.
- Hand it to your agent privately — do **not** paste it into chat, Git, an issue, or a screenshot.
- Your agent will inject it into the execution environment only, then verify it read-only: the URL must be HTTPS with no embedded username/password, and `getGenesisHash` must return `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. Only the words "Dedicated RPC verified as Devnet" should be printed.

**2. Provide the three original smoke keypairs, or authorize a recovery path**
- Look in your approved private custody/backup for the original `smoke-sponsor.json`, `smoke-winner.json`, and `smoke-loser.json`. The keypair backup DOCX we produced earlier contains only the deploy and program keypairs — so these three must come from elsewhere.
- If found: place them in the ignored `wallets/` directory of the private checkout, with directory mode `0700` and file mode `0600`. Derive each public key locally with `solana-keygen pubkey <file>` and confirm they match your prior public-address records. Never display the private keys.
- If they cannot be recovered: state explicitly in writing that you authorize using **fresh, distinct** smoke identities for this one run. Your agent must record that decision and the three new **public** addresses in the repo commit, and note the deviation from the handoff's "do not replace existing identities" rule. Do not silently generate replacements.

**3. Confirm the submission-portal deadline**
- Log in to the submission portal and confirm the deadline is **Tuesday, 8 December 2026, 4:00 p.m. ET (10:00 p.m. WAT)**. Report the exact wording back — no screenshots containing secrets.

## What your agent must then do

- Send the owner those steps, receive the three inputs, and verify each one.
- Preflight already completed on my side: payer balance **10.221467225 SOL** (covers the 1.619653237 SOL estimate); genesis, program ID, loader, upgrade authority `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw`, binary hash `eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4`, and rents all match the pins. PR #8: 52/52 tests, build and lint clean. PR #9: 47/47 tests, build and lint clean. Rust: 16/16. Local-validator suites are blocked here by sandbox io_uring — report that honestly, do not claim they passed.
- **Commit** only non-sensitive artifacts: the corrected README upgrade-authority line (the current `Cth38…` value is stale), a short preflight/recovery decision record, and the confirmed deadline. Keep PR #8 and PR #9 as drafts; do not merge them.
- Never commit private keys, seed phrases, `.env` files, or the RPC URL. Check `git status` and `git diff --cached` before committing. The local git remote may embed a token — never echo it.
- After the commit, **stop and wait**. Do not run `npm run devnet:smoke -- --execute`; do not deploy or upgrade; no mainnet or testnet. I will tell you `CONTINUE` when the owner approves the bounded Devnet lifecycle.
