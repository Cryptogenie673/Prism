# Devnet smoke result — 6 December 2026

The funded lifecycle completed on **Devnet only** against program `8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc`, using PR #8 revision `428b4d7` and the pinned binary hash `eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4`. The owner explicitly authorized creating fresh signer identities and running the test in this sandbox.

## Signers (public keys only)

| Role | Public address | Status |
| --- | --- | --- |
| Deployer / payer / upgrade authority | `DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw` | Original identity preserved |
| Sponsor | `Hz6ZySLkKRmVWy2C3C2ENgkUXF72k8aQV7u4z9A3gsR3` | Fresh, owner-authorized |
| Winner | `g2sLgxzeSusZ25Gm6mPtDrj9uJhmio6beYizVKsV9UX` | Fresh, owner-authorized |
| Loser | `6XCCbLLk5k9gYwBpiHw22TXjda7qMsqm1ad9eFaLBbiF` | Fresh, owner-authorized |

The three smoke keys were unrecoverable; fresh distinct identities were generated under the owner's written instruction rather than invented silently. Keypairs remain in a private, owner-only `wallets/` directory (mode `0700` directory, `0600` files) and are gitignored.

## Market and outcome

- Market address: `G4yeEPv2L3M49viDKCGN3UtwG8G7xjGd7aXFc9TvhpmH`
- Outcomes A/B/C/D, ten shares each for winner A and loser B; close slot `529856953`.
- Final state: `resolved`, winner `0`, sequence `2`, remaining liability `0`.
- Exposures at resolution: `[100000, 100000, 0, 0]` ticks, exactly as planned.
- Sponsor withdrew excess after both claims; no outstanding liability remained.

## Finalized public signatures

| Step | Signature |
| --- | --- |
| fund sponsor | `2rVSzhLTLdq8WVwNDZi6nroyBoY72wZFmY2gqxPRHThMaKPgJYTpNNrmHZy9frk1aPoeBe2jTWNdgyDRnzs67iv1` |
| fund winner | `362SZNFMAnUD4WNmtwp1k2NsT36Z4PEdUDDnjPKSmNo3jVyqMX2WCfLzWCgBdRvepQewqDD22DETAp6RLoQ7yQdk` |
| fund loser | `2TCKNLFgBcTMvWNmrj85dduE2PCMaqAanoZaFQBoMro67QhvgGrcykTiBb9zuU5jMQYbb1CBpq2bzQuEbQgWzSWK` |
| create market | `2rddKNucN4w8ZnsSuSwge8WPXso86emB1BjpaXTKM7n9cubYAGBsSVikFfKpL6YLKZZPVj7ng6aWZV8w6M13JJdv` |
| buy winner | `5zq2dv7SFNLzQRsgfmRUCvvkQ4Y4PYVpQ6zCtKAQ6KSqY7V4MA8CKTGDkbacWatmCXSuD6H3JQ2dtXRmPjQgKVE2` |
| buy loser | `3LNbAA51DiAEsg7s7GxEujax3VXmFSqqk1UYSvCtrmYLvqDUwu57e1fvvHyriX7gnPh8EJkx5hnJPB5QYwYSYVQK` |
| resolve market | `3AAJmH1iiG2tUVcqMqhKUjWhDQs1eWF8kp3pBs24voEbYFosBanvWVRDTfrwtS31b8PpKV6ABPacRQgkF9TR2tqU` |
| claim winner | `4zV98o8isGWmtgsrSDkXHN8s6LSqouvSbcXiMHLFProUjALBCPd49d7cKkJNw1Z5qeYDYmCRyBDwc4eGiuSU9mDA` |
| claim loser | `541g5ybFKsEZofJwsV5M5ZH6ccVjejACQD1uHSnJNYq6dUi4eHh1JqVHtAWFBAU9LoMR9UFko9Na32mrVEC3T3o3` |
| withdraw excess | `3UgbSRMaAZFcnrktZiLYbHv13nZkTKoLH3VigmEREX2QrV8iuCYzftoGhaNfC7AaQmxEu8LY9RnRchDsSiosCmGa` |

All ten signatures were re-read as `finalized` with `err: null`. The persistent journal recorded each signature before broadcast; two interrupted runs were resumed by reconciling finalized signatures, never by resubmitting.

## Balances and cost

| Wallet | Before | After |
| --- | --- | --- |
| Payer | 10.221467225 SOL | 8.601813988 SOL |
| Sponsor | 0 | 1.357543843 SOL |
| Winner | 0 | 0.179046982 SOL |
| Loser | 0 | 0.079703537 SOL |

Net payer cost: **1.619653237 SOL**, exactly the reviewed estimate. The winner's final balance includes the 0.1 SOL gross payout less trade charge, fees and position rent; the loser received no payout.

## Independent read-only verification

The collaborator's agent queried the pinned Devnet genesis, all ten signatures with transaction-history search, each finalized transaction, and the market, vault and positions via public Devnet RPC. All ten transactions were finalized with `err: null` at slots `529856636`–`529856989`. Each transaction's fee payer matched the expected role. Transaction metadata independently confirmed a 0.1 SOL gross winning claim, a zero losing claim, and 1.619653237 SOL in payer debits including the funding transfer fees.

The finalized account read at slot `529882611` confirmed winner `0` (A), sequence `2`, exposures `[100000, 100000, 0, 0]`, and zero outstanding liability. Both positions were marked claimed. The vault retained 432,600 lamports, equal to its rent reserve. The deployment payer held 8.601813988 Devnet SOL.

The completed run used public RPC in the release operator's sandbox. The owner's separate Windows Node.js check verifies access to the dedicated Helius endpoint for future operations. Retain the completed journal in private custody. The completed test requires no further writes, key transfers, or funding.

## Deviations and residual gates

- The dedicated Helius URL was not available in this sandbox. The run used `https://api.devnet.solana.com`; transient concurrent-simulation and confirmation failures were handled by the journal's reconcile-on-restart path. No key or RPC credential was exposed.
- The three smoke keypairs are fresh, not the originals, under explicit owner authorization.
- This successful lifecycle does **not** authorize a program upgrade, rollout, or production change. PR #8 and PR #9 remain drafts. Hosted feed verification and the deadline confirmation remain separate gates.
