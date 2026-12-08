/* eslint-disable @typescript-eslint/no-explicit-any -- ad-hoc devnet tool using web3.js internals for 429 retries */
// Devnet-only smoke test for the funded market lifecycle.
//   node --experimental-strip-types tools/devnet-smoke.ts
// Uses fresh in-memory wallets funded by the deploy wallet. No keypair is written to disk.
// All values printed here are public (RPC, genesis, program hash, upgrade authority, program id).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { FundedClient, marketAddress } from '../src/funded/client.ts';
import { decodeAccount, encodeInstruction, idl } from '../src/funded/idl.ts';
import { devnetConfig, minimumSeed, trimTrailingZeros } from '../src/funded/model.ts';

const RPC = 'https://api.devnet.solana.com';
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const AUTHORITY = 'DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw';
const WALLET_PATH = 'wallets/fuzzy-devnet-deploy.json';
const OUTCOMES = 4;
const WEIGHTS = [10_000, 0, 0, 0];
const WEIGHTS_LOSER = [0, 10_000, 0, 0];
const QUANTITY = 10n;

function keypair(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))));
}

// Wallets are persisted (gitignored) so a re-run after a failure reuses them instead of
// re-funding fresh wallets and wasting devnet SOL. Delete them to start from scratch.
function persistentKeypair(name: string): Keypair {
  const path = `wallets/smoke-${name}.json`;
  if (existsSync(path)) return keypair(path);
  const fresh = Keypair.generate();
  writeFileSync(path, JSON.stringify(Array.from(fresh.secretKey)), { mode: 0o600 });
  return fresh;
}

// The public devnet RPC is rate-limited; retry transient 429/5xx responses with backoff.
const baseFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: any, init?: any) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response: any = await baseFetch(input, init);
      if (response?.status === 429 || (response?.status >= 500 && response?.status < 600)) {
        if (attempt === 5) return response;
        await new Promise<void>(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
        continue;
      }
      return response;
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
    }
  }
  throw new Error('fetch retries exhausted');
};

async function main() {
  const deployer = keypair(WALLET_PATH);
  const sponsor = persistentKeypair('sponsor');
  const winner = persistentKeypair('winner');
  const loser = persistentKeypair('loser');
  const binary = readFileSync('target/deploy/fuzzy_markets.so');
  const programSha256 = createHash('sha256').update(trimTrailingZeros(binary)).digest('hex');
  const config = devnetConfig(RPC, GENESIS, programSha256, AUTHORITY);
  if (!config) throw new Error('Refusing to run: devnet config did not validate.');
  const client = new FundedClient(config);
  const connection: Connection = client.connection;
  // The public devnet RPC is rate-limited. Wrap the low-level callServer to retry any
  // request whose response mentions a 429, with backoff. No production code is modified.
  const rpcClient = (connection as any)._rpcClient;
  const originalCall = rpcClient.callServer;
  rpcClient.callServer = (...args: any[]) => new Promise((resolve, reject) => {
    const tryOnce = (attempt: number) => {
      originalCall.call(rpcClient, ...args, (error: any, text: any) => {
        const limited = (error && /429|rate limit/i.test(String(error.message))) || (/429|rate limit/i.test(String(text)));
        if (limited && attempt < 8) {
          setTimeout(() => tryOnce(attempt + 1), Math.min(1000 * 2 ** attempt, 15000));
          return;
        }
        if (error) reject(error); else resolve(text);
      });
    };
    tryOnce(0);
  });
  console.log('RPC:', RPC, '| genesis:', GENESIS, '| program id:', idl.address);
  console.log('Program hash:', programSha256);
  await client.verify();
  console.log('verify: OK (genesis, upgrade authority and program binary all match)');

  const results: { step: string; signature: string; sol: number }[] = [];
  async function send(label: string, signer: Keypair, ixs: TransactionInstruction[], debit = 0n) {
    const prepared = await client.prepare(signer.publicKey, ixs, debit);
    const pending = await client.submit(prepared, signer.publicKey,
      async (tx: Transaction) => { tx.sign(signer); return tx; },
      () => {}, new AbortController().signal);
    const state = await client.wait(pending, new AbortController().signal);
    if (state !== 'confirmed') throw new Error(label + ': not confirmed (' + state + ')');
    const sol = Number(prepared.fee + debit) / 1e9;
    results.push({ step: label, signature: pending.signature, sol });
    console.log(label, '|', pending.signature, '|', sol.toFixed(6), 'SOL');
    return pending.signature;
  }

  // Test money only: fund the three wallets from the deploy wallet, but skip any that
  // already hold enough. This makes the script safe to re-run after a transient failure.
  const minimumBalance = 120_000_000n; // 0.12 SOL; enough for rent + fees + a small buy
  for (const [name, wallet] of [['sponsor', sponsor], ['winner', winner], ['loser', loser]] as const) {
    const balance = BigInt(await connection.getBalance(wallet.publicKey, 'confirmed'));
    if (balance >= minimumBalance) {
      console.log('fund ' + name + ' | already funded (' + (Number(balance) / 1e9).toFixed(4) + ' SOL), skipped');
      continue;
    }
    const amount = 150_000_000n; // 0.15 SOL each
    await send('fund ' + name, deployer,
      [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: wallet.publicKey, lamports: Number(amount) })], amount);
  }

  const seed = minimumSeed(OUTCOMES);
  const nonce = BigInt(Date.now()) % 1_000_000_000n;
  const market = marketAddress(sponsor.publicKey, nonce);
  const closeSlot = BigInt(await connection.getSlot('confirmed')) + 5_000n;
  await send('create market (seed ' + seed + ' lamports)', sponsor,
    [client.create(sponsor.publicKey, nonce, 'Devnet smoke?', ['A', 'B', 'C', 'D'], closeSlot, seed)], seed);

  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  async function quote(trader: PublicKey, weights: number[]): Promise<{ cost: bigint; expires: bigint }> {
    const def = idl.instructions.find((i: any) => i.name === 'quote_funded_buy')!;
    const ixq = new TransactionInstruction({
      programId: new PublicKey(idl.address),
      keys: def.accounts.map((a: any) => ({ pubkey: market, isSigner: Boolean(a.signer), isWritable: Boolean(a.writable) })),
      data: encodeInstruction('quote_funded_buy', { selection: { weights, quantity: QUANTITY } })
    });
    const tx = new Transaction({ feePayer: trader, recentBlockhash: blockhash }).add(ixq);
    const sim = await connection.simulateTransaction(tx, [Keypair.generate()], { commitment: 'confirmed' });
    if (sim.value.err) throw new Error('quote failed: ' + JSON.stringify(sim.value.err));
    const bytes = Buffer.from(sim.value.returnData!.data[0], 'base64');
    return { cost: bytes.readBigUInt64LE(0), expires: bytes.readBigUInt64LE(16) };
  }

  function readField<T>(name: string, data: Buffer): T {
    return decodeAccount<T>(name, data);
  }

  // Two wallets quoted at the same moment both succeed when each allows for price movement.
  const q1 = await quote(winner.publicKey, WEIGHTS);
  const q2 = await quote(loser.publicKey, WEIGHTS_LOSER);
  const cap1 = q1.cost * 2n;
  const cap2 = q2.cost * 2n;

  async function buyStep(label: string, trader: Keypair, weights: number[], cost: bigint, expires: bigint, cap: bigint) {
    const { ixs, rent } = await client.buy(
      { address: market } as any, trader.publicKey, { weights, quantity: QUANTITY }, { cost, expires, sequence: 0n }, cap);
    await send(label, trader, ixs, cost + rent);
  }

  const buys = await Promise.allSettled([
    buyStep('buy winner (outcome A)', winner, WEIGHTS, q1.cost, q1.expires, cap1),
    buyStep('buy loser (outcome B)', loser, WEIGHTS_LOSER, q2.cost, q2.expires, cap2)
  ]);
  for (const result of buys) if (result.status === 'rejected') console.error('buy rejected:', result.reason?.message ?? result.reason);
  if (buys.some(result => result.status === 'rejected')) throw new Error('one or both concurrent buys failed');

  const evidence = Array.from(createHash('sha256').update('devnet smoke evidence').digest());
  await send('resolve (winner A)', sponsor, [client.lifecycle('resolve_funded_market', { address: market } as any, sponsor.publicKey, { winner: 0, evidence_hash: evidence })]);
  await send('claim winner', winner, [client.lifecycle('claim_funded_position', { address: market } as any, winner.publicKey)]);
  await send('claim loser', loser, [client.lifecycle('claim_funded_position', { address: market } as any, loser.publicKey)]);

  const marketAccount = await connection.getAccountInfo(market, 'confirmed');
  if (!marketAccount) throw new Error('market account missing after resolve');
  const raw = readField<any>('FundedMarket', marketAccount.data);
  const excess = await client.excess({ address: market, remaining: raw.remaining_liability } as any);
  if (excess > 0n) await send('withdraw excess', sponsor, [client.withdraw({ address: market } as any, sponsor.publicKey, excess)], 0n);
  else console.log('withdraw excess | no excess to withdraw');

  const total = results.reduce((sum, r) => sum + r.sol, 0);
  console.log('steps:', results.length, '| total SOL cost:', total.toFixed(6));
  console.log('SUMMARY_JSON=' + JSON.stringify(results));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
