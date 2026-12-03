import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  entitlement, formatSol, localConfig, marketActions, minimumSeed, parseSol, parseUnsigned,
  payout, priceImpact, quoteCap, selectionWeights, spendableRpcLamports, MAX_U64, type MarketState
} from '../src/funded/model.ts';

const genesis = 'Abcdefghijkmnopqrstuvwxyz123456789';
const hash = 'a'.repeat(64);
const market: MarketState = {
  status: 'open', sponsor: 'sponsor', closeSlot: 100n, deadline: 250n, sequence: 0n, winner: null
};
const position = { claimed: false, paid: 73n, exposures: [12_000n, 60_000n, 0n, 0n] };

test('funded mode requires a loopback page, loopback RPC and pinned local identity', () => {
  assert.ok(localConfig('localhost', 'http://127.0.0.1:8899', genesis, hash));
  for (const rpc of [
    'https://api.devnet.solana.com', 'https://api.mainnet-beta.solana.com',
    'http://127.0.0.1:8899@elsewhere.test', 'http://127.0.0.1:8899?proxy=1',
    'http://127.0.0.1:8899/remote', 'http://localhost:8899'
  ]) assert.equal(localConfig('localhost', rpc, genesis, hash), null);
  assert.equal(localConfig('preview.vercel.app', 'http://127.0.0.1:8899', genesis, hash), null);
  assert.equal(localConfig('localhost', 'http://127.0.0.1:8899', 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1', hash), null);
  assert.equal(localConfig('localhost', 'http://127.0.0.1:8899', genesis, ''), null);
});

test('SOL amounts, seeds, and caps use integer lamports without floating point', () => {
  assert.equal(parseSol('1.000000001'), 1_000_000_001n);
  assert.equal(formatSol(1_000_000_001n), '1.000000001 SOL');
  assert.equal(parseSol('18446744073.709551615'), MAX_U64);
  for (const input of ['1.0000000001', '1e8', '-1', '18446744073.709551616']) assert.throws(() => parseSol(input));
  assert.equal(minimumSeed(4), 1_386_294_362n);
  assert.equal(quoteCap(101n, 50n), 102n);
  assert.throws(() => quoteCap(MAX_U64, 1n));
  assert.throws(() => parseUnsigned('1.5', 1000n, 'Quantity'));
  assert.equal(spendableRpcLamports(21), 21n);
  assert.ok(spendableRpcLamports(Number(9_007_199_254_740_995n)) <= 9_007_199_254_740_995n);
});

test('weighted exposures are independent and price impact sums to zero', () => {
  const weights = selectionWeights(['100', '60.01', '0', '100'], 3);
  assert.deepEqual(weights, [10_000, 6_001, 0, 0]);
  assert.equal(payout(BigInt(weights[1]) * 2n), 12_002_000n);
  assert.throws(() => selectionWeights(['0', '0'], 2));
  assert.throws(() => selectionWeights(['100.01', '0'], 2));
  const deltas = priceImpact([0n, 0n, 0n, 0n], weights, 20n, 3);
  assert.ok(deltas[0] > 0 && deltas[2] < 0);
  assert.ok(Math.abs(deltas.reduce((sum, value) => sum + value, 0)) < 1e-10);
});

test('lifecycle actions mirror signer and exact deadline boundaries', () => {
  assert.equal(marketActions(market, 99n, 'sponsor').buy, true);
  assert.equal(marketActions(market, 99n, 'sponsor').resolve, false);
  assert.equal(marketActions(market, 100n, 'sponsor').resolve, true);
  assert.equal(marketActions(market, 100n, 'other').resolve, false);
  assert.equal(marketActions(market, 100n, 'other').cancel, false);
  assert.equal(marketActions({ ...market, sequence: 1n }, 249n, 'sponsor').cancel, false);
  assert.equal(marketActions(market, 250n, 'sponsor').resolve, false);
  assert.equal(marketActions(market, 250n, 'other').cancel, true);
});

test('portfolio shows weighted winning payout, exact refunds, and one-time claims', () => {
  assert.equal(entitlement(market, position), null);
  assert.equal(entitlement({ ...market, status: 'resolved', winner: 1 }, position), 60_000_000n);
  assert.equal(entitlement({ ...market, status: 'cancelled' }, position), 73n);
  assert.equal(entitlement({ ...market, status: 'cancelled' }, { ...position, claimed: true }), null);
});

test('wire encoding follows generated instruction and account discriminators', async () => {
  const { encodeInstruction, encodeAccount, decodeAccount, decodeQuote, idl } = await import('../src/funded/idl.ts');
  const { PublicKey } = await import('@solana/web3.js');
  const encoded = encodeInstruction('buy_funded_position', {
    selection: { weights: [10_000, 6_000, 0, 0], quantity: 2n },
    max_cost_lamports: 90_000_000n, expected_sequence: 7n, expires_at_slot: 111n
  });
  assert.deepEqual([...encoded.slice(0, 8)], idl.instructions.find(i => i.name === 'buy_funded_position')?.discriminator);
  assert.equal(encoded.readUInt16LE(10), 6_000);
  assert.equal(BigInt(encoded.readBigUInt64LE(16).toString()), 2n);
  assert.equal(BigInt(encoded.readBigUInt64LE(40).toString()), 111n);
  const wallet = new PublicKey(idl.address);
  const positionInfo = { market: wallet, trader: wallet, exposures: [20_000n, 12_000n, 0n, 0n], paid_lamports: 90_000_000n, claimed: true };
  const data = encodeAccount('FundedPosition', positionInfo);
  assert.equal(data.length, 113);
  assert.deepEqual(decodeAccount('FundedPosition', data), positionInfo);
  assert.throws(() => decodeAccount('MarketVault', data));
  assert.throws(() => decodeQuote(data));
  assert.throws(() => encodeInstruction('withdraw_funded_excess', { lamports: MAX_U64 + 1n }));
});
