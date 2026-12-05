# Release rehearsal and Preview checks

The funded Devnet smoke run is complete. Use its [public reconciliation](https://github.com/fuzzy-markets/fuzzy-markets/blob/docs/agent-handoff/docs/DEVNET_SMOKE_RESULT.md#independent-read-only-verification) for live chain evidence. The release candidate keeps the existing SOL collateral and program. No additional Devnet transaction is needed for this rehearsal.

## Local judge flow

1. From the reviewed feature commit, run `npm ci`, then `npm run dev -- --host 127.0.0.1`. Select **Practice (simulated)**. This flow also works with the WAN disconnected after dependencies are installed.
2. Set SOL to 15%, leave ETH at 100%, and spend 10 practice credits. Show the conditional payouts. Place the prediction and compare the opening 25% odds with the odds after the trade.
3. Settle the round. SOL wins on the simulated return. The Practice Portfolio shows a 4.74-credit payout and a 5.26-credit net loss. Explain how backing the winner at a small weight can still produce a net loss. Repeat on mobile. The demo wallet and live positions remain separate.
4. Show the funded ticket using a local-validator rehearsal or its screenshots. Point out maximum trade charge, rent and estimated network fee. Use the recorded finalized Devnet payout for chain evidence.

## Approved Preview

- Build an explicitly approved, reviewed commit in a Preview environment. Preserve the existing production and combined-app targets. A Preview with funded mode can expose its Vite RPC configuration to the browser. Use a separate restricted Devnet browser credential and keep the smoke-runner credential private.
- Verify that Markets, Portfolio, Analysis and Practice open on desktop and mobile. Check the Preview’s same-origin current-price and candle responses for the venue and quote currency. Confirm the full five-minute demo window settles from real opening and closing candles from the locked venue. In fixture tests, verify that missing or stale evidence voids and refunds the market.
- In a permitted network, run the independent venue probes below. These reconstruct a five-minute virtual-credit settlement using real exchange data. They complement the hosted check. For Binance and Kraken, record whether each served a fresh complete current snapshot and a verifiable historical pair of boundaries.

  ```sh
  npm run test:live-prices -- --venue=binance
  npm run test:live-prices -- --venue=kraken
  ```

  On Windows, use `npm.cmd`.

- Keep the verified commit and screenshots with the review. Confirm the deadline in the organizer’s portal before submitting. Any Devnet deployment or program upgrade requires explicit collaborator `CONTINUE`. A rehearsal, code review, or passing Preview is a separate checkpoint.
