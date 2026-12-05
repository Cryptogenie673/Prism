// Executes only with --execute, existing Devnet keypairs and the pinned release binary.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SystemProgram, type Keypair, type TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { FundedClient, marketAddress, marketSpace, positionSpace, vaultSpace, type Market } from '../src/funded/client.ts';
import { idl } from '../src/funded/idl.ts';
import { devnetConfig, formatSol, maxCharge, minimumSeed, TICKS_PER_SHARE, trimTrailingZeros } from '../src/funded/model.ts';
import {
  existingWallet, fundingTargets, lockJournal, OUTCOMES, QUANTITY, runStep, SmokeError, SmokeJournal, steps,
  topUp, TRADE_CAP, TRADING_SLOTS, waitForClose, waitForFinality, type Attempt, type Step,
} from './devnet-smoke-state.ts';

const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const AUTHORITY = 'DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw';
const PROGRAM_SHA256 = 'eaa40df70bdc793826af772a43c0a67b3eb70766bf59d57fb62f8f81a8630de4';
const QUESTION = 'Devnet smoke?';
const SEED = minimumSeed(OUTCOMES.length);
const EVIDENCE = createHash('sha256').update('devnet smoke evidence').digest();

async function main() {
  if (!process.argv.includes('--execute')) {
    throw new SmokeError('Execution requires explicit approval and npm run devnet:smoke -- --execute.');
  }
  const config = devnetConfig(process.env.DEVNET_SMOKE_RPC_URL, GENESIS, PROGRAM_SHA256, AUTHORITY);
  if (!config) throw new SmokeError('Set DEVNET_SMOKE_RPC_URL to an HTTPS Devnet endpoint in the secure runtime environment.');
  const directory = process.env.DEVNET_SMOKE_WALLET_DIR || 'wallets';
  const deployer = existingWallet(directory, 'fuzzy-devnet-deploy.json');
  const sponsor = existingWallet(directory, 'smoke-sponsor.json');
  const winner = existingWallet(directory, 'smoke-winner.json');
  const loser = existingWallet(directory, 'smoke-loser.json');
  const publicKeys = [deployer, sponsor, winner, loser].map(wallet => wallet.publicKey.toBase58());
  if (publicKeys[0] !== AUTHORITY || new Set(publicKeys).size !== publicKeys.length) {
    throw new SmokeError('The deployment wallet must match the pinned authority, and all four identities must be distinct.');
  }
  let binary: Buffer;
  try {
    binary = readFileSync(process.env.DEVNET_SMOKE_PROGRAM_BINARY || 'target/deploy/fuzzy_markets.so');
  } catch {
    throw new SmokeError('The verified local program binary is unavailable.');
  }
  if (createHash('sha256').update(trimTrailingZeros(binary)).digest('hex') !== PROGRAM_SHA256) {
    throw new SmokeError('The local program binary does not match the pinned Devnet hash.');
  }

  const client = new FundedClient(config);
  const { connection } = client;
  await client.verify();
  const path = process.env.DEVNET_SMOKE_JOURNAL_PATH || join(directory, 'devnet-smoke-state.jsonl');
  const unlock = lockJournal(path);
  try {
    const journal = new SmokeJournal(path, JSON.stringify([GENESIS, idl.address, PROGRAM_SHA256, ...publicKeys]),
      () => randomBytes(8).readBigUInt64LE());
    const address = marketAddress(sponsor.publicKey, journal.nonce);
    console.log('Verified Devnet program', idl.address, '| smoke market', address.toBase58());

    const confirm = (attempt: Attempt) => waitForFinality(attempt,
      async () => (await connection.getSignatureStatuses([attempt.signature], { searchTransactionHistory: true })).value[0],
      () => connection.getBlockHeight('finalized'));
    const interrupted = () => Promise.reject(new SmokeError('A pending transaction must be reconciled before preparing another.'));
    const broadcast = (bytes: Uint8Array) => connection.sendRawTransaction(bytes, {
      preflightCommitment: 'confirmed', maxRetries: 0,
    });

    // Reconcile previous signatures through reads before making any new transactions.
    for (const step of steps) {
      if (journal.entries.get(step)?.state === 'pending') {
        console.log('Reconciling', step);
        await runStep(journal, step, interrupted, broadcast, confirm);
      }
    }

    async function send(step: Step, wallet: Keypair, build: () => Promise<{
      ixs: TransactionInstruction[]; debit: bigint;
    } | null>) {
      await runStep(journal, step, async () => {
        console.log('Preparing', step);
        const next = await build();
        if (!next) return null;
        await client.verify();
        const prepared = await client.prepare(wallet.publicKey, next.ixs, next.debit);
        if (topUp(prepared.required, await connection.getBalance(wallet.publicKey, 'confirmed')) > 0n) {
          throw new SmokeError(step + ' requires ' + formatSol(prepared.required) + ' in the signer wallet.');
        }
        prepared.transaction.sign(wallet);
        const signature = prepared.transaction.signature;
        if (!signature) throw new SmokeError('Missing fee payer signature for ' + step + '.');
        return {
          bytes: prepared.transaction.serialize(),
          attempt: { signature: bs58.encode(signature), lastValidBlockHeight: prepared.validity.lastValidBlockHeight },
        };
      }, broadcast, confirm);
      const entry = journal.entries.get(step);
      if (entry?.state === 'finalized') console.log(step + ' | ' + entry.attempt.signature + ' | finalized');
    }

    const funding = [['fund sponsor', sponsor], ['fund winner', winner], ['fund loser', loser]] as const;
    const notFunded = funding.filter(([step]) => !journal.entries.has(step));
    if (notFunded.length) {
      const [market, vault, position, sample] = await Promise.all([
        client.rent(marketSpace), client.rent(vaultSpace), client.rent(positionSpace),
        client.prepare(deployer.publicKey, [SystemProgram.transfer({
          fromPubkey: deployer.publicKey, toPubkey: sponsor.publicKey, lamports: 0,
        })]),
      ]);
      // Every step uses one signature and no priority-fee instruction. Send checks the actual fee again.
      const targets = fundingTargets({ market, vault, position }, sample.fee);
      const transfers = await Promise.all(notFunded.map(async ([step, wallet]) => {
        const target = wallet === sponsor ? targets.sponsor : targets.trader;
        return { step, wallet, amount: topUp(target, await connection.getBalance(wallet.publicKey, 'finalized')) };
      }));
      const required = transfers.reduce((sum, { amount }) => sum + (amount > 0n ? amount + sample.fee : 0n), 0n);
      console.log('Sponsor target', formatSol(targets.sponsor), '| trader target', formatSol(targets.trader),
        '| deployment wallet required', formatSol(required));
      if (topUp(required, await connection.getBalance(deployer.publicKey, 'finalized')) > 0n) {
        throw new SmokeError('The deployer cannot cover all planned funding transfers and fees.');
      }
      for (const { step, wallet, amount } of transfers) {
        await send(step, deployer, async () => amount === 0n ? null : {
          ixs: [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: wallet.publicKey, lamports: amount })],
          debit: amount,
        });
      }
    }

    await send('create market', sponsor, async () => {
      if (await client.market(address)) throw new SmokeError('The market exists without a finalized creation entry. Verify it manually.');
      if (journal.closeSlot === undefined) {
        const close = BigInt(await connection.getSlot('confirmed')) + TRADING_SLOTS;
        journal.record({ type: 'close', slot: close.toString() });
      }
      const close = journal.closeSlot;
      if (close === undefined || BigInt(await connection.getSlot('confirmed')) >= close) {
        throw new SmokeError('The planned close slot has passed. Preserve the journal and review the run before recovery.');
      }
      const [marketRent, vaultRent] = await Promise.all([client.rent(marketSpace), client.rent(vaultSpace)]);
      return { ixs: [client.create(sponsor.publicKey, journal.nonce, QUESTION, OUTCOMES, close, SEED)],
        debit: SEED + marketRent + vaultRent };
    });

    async function readMarket(): Promise<Market> {
      const market = await client.market(address);
      if (!market || market.sponsor !== publicKeys[1] || market.question !== QUESTION ||
          market.closeSlot !== journal.closeSlot || JSON.stringify(market.outcomes) !== JSON.stringify(OUTCOMES)) {
        throw new SmokeError('The on-chain smoke market does not match the journal.');
      }
      return market;
    }

    async function buy(step: 'buy winner' | 'buy loser', trader: Keypair, weights: number[]) {
      await send(step, trader, async () => {
        const market = await readMarket();
        const { blockhash } = await connection.getLatestBlockhash('confirmed');
        const selection = { weights, quantity: QUANTITY };
        const quote = await client.quote(market, trader.publicKey, selection, blockhash);
        if (quote.cost > TRADE_CAP) throw new SmokeError('The quote exceeds the smoke test trade cap.');
        const withSlippage = maxCharge(quote.cost);
        const cap = withSlippage < TRADE_CAP ? withSlippage : TRADE_CAP;
        const { ixs, rent } = await client.buy(market, trader.publicKey, selection, quote, cap);
        return { ixs, debit: cap + rent };
      });
    }

    // Wait for both tasks even if one fails. A second process must never take the lock while either is active.
    const purchases = await Promise.allSettled([
      buy('buy winner', winner, [10_000, 0, 0, 0]),
      buy('buy loser', loser, [0, 10_000, 0, 0]),
    ]);
    const failed = purchases.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;

    await send('resolve market', sponsor, async () => {
      const market = await readMarket();
      await waitForClose(market.closeSlot, market.deadline, async () => BigInt(await connection.getSlot('confirmed')));
      const closed = await readMarket();
      const expected = [QUANTITY * TICKS_PER_SHARE, QUANTITY * TICKS_PER_SHARE, 0n, 0n];
      if (closed.status !== 'open' || closed.sequence !== 2n ||
          expected.some((exposure, index) => closed.exposures[index] !== exposure)) {
        throw new SmokeError('The closed smoke market has unexpected activity. Preserve it for manual review.');
      }
      return { ixs: [client.lifecycle('resolve_funded_market', closed, sponsor.publicKey,
        { winner: 0, evidence_hash: Array.from(EVIDENCE) })], debit: 0n };
    });

    const resolved = await readMarket();
    if (resolved.status !== 'resolved' || resolved.winner !== 0 || resolved.evidence !== EVIDENCE.toString('hex')) {
      throw new SmokeError('The market did not resolve with the expected winner and evidence.');
    }
    for (const [step, trader] of [['claim winner', winner], ['claim loser', loser]] as const) {
      await send(step, trader, async () => ({
        ixs: [client.lifecycle('claim_funded_position', resolved, trader.publicKey)], debit: 0n,
      }));
    }
    await send('withdraw excess', sponsor, async () => {
      const market = await readMarket();
      if (market.remaining !== 0n) throw new SmokeError('Outstanding liability remains after both claims.');
      const excess = await client.excess(market);
      return excess > 0n ? { ixs: [client.withdraw(market, sponsor.publicKey, excess)], debit: 0n } : null;
    });
    console.log('Smoke lifecycle finalized. Keep the journal with its public transaction signatures.');
  } finally {
    unlock();
  }
}

main().catch(error => {
  // Vendor errors can include the credential-bearing RPC URL. Only display messages we constructed.
  console.error(error instanceof SmokeError ? error.message : 'Smoke test stopped. Inspect the journal and RPC health before resuming.');
  process.exitCode = 1;
});
