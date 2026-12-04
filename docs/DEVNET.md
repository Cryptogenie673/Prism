# Funded mode on Solana devnet (test SOL only)

Funded mode is **off by default**. It only runs on the strict local validator unless a deployment explicitly pins devnet.
Devnet SOL has no value. Never point these settings at mainnet; the app refuses any genesis hash that is not devnet's.
The former program ID 83xZCXAXJKtXsXgqDu3cfFxBnNr9tg1SGJDfCHFsftkq was replaced by DbwKD8vtJVK1U6B4SSx6SP3tDWgVf2WBpQR7MMMA6FUo; do not use the old address.

## What is checked in the browser before any transaction
- The RPC genesis hash equals the pinned devnet genesis hash.
- The RPC URL is https and has no embedded credentials (an API key in the path or query is fine).
- The deployed program is the expected upgradeable program: its **upgrade authority** equals the pinned key, and the
  SHA-256 of the binary (trailing zero padding removed) equals the pinned hash.

## Deploy and pin
1. `anchor build` (regenerates the IDL; commit `src/fuzzy_markets.json` if it changed).
2. Get several devnet SOL (program rent plus a temporary upload buffer). The public faucet is rate limited; retry or use another faucet.
3. `anchor deploy --provider.cluster devnet`
4. `solana program show DbwKD8vtJVK1U6B4SSx6SP3tDWgVf2WBpQR7MMMA6FUo --url devnet` and copy the **Authority** line.
5. `solana genesis-hash --url devnet`
6. `npm run devnet:program-hash` prints the hash and the exact environment block.
7. Set in the hosting environment, then rebuild the site:
```
VITE_FUNDED_NETWORK=devnet
VITE_DEVNET_RPC=<dedicated https devnet RPC, not the public endpoint>
VITE_FUNDED_DEVNET_GENESIS=<step 5>
VITE_FUNDED_DEVNET_PROGRAM_SHA256=<step 6>
VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY=<step 4>
```
**Every program upgrade changes the hash.** Repeat steps 6-7 after each `anchor deploy`, or the site will refuse to trade.

## Trust model (state this in the README and the demo)
- The sponsor alone resolves a market and records an evidence hash that the program does not verify. The sponsor cannot buy
  in their own market, but could use a second wallet. This is acceptable for test SOL, not for real value.
- The program stays upgradeable on devnet so bugs can be fixed. For mainnet, use a multisig authority or an immutable program,
  add an oracle or dispute window, and get an audit.
- Buying no longer uses a market sequence number. Price protection is the `max_cost_lamports` cap; the app sets it to the quote plus 2%.
