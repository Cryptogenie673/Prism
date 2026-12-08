import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clusterApiUrl } from '@solana/web3.js';
import {
  entitlement, formatSol, localConfig, marketActions, minimumSeed, parseSol, parseUnsigned,
  payout, fundedProbabilities, findFundedBudgetQuote, maxFundedQuantity, selectionWeights,
  spendableRpcLamports, maxCharge, fundedTradeCap, devnetConfig, trimTrailingZeros, MAX_U64, type MarketState
} from '../src/funded/model.ts';
import { devnetRpc, devnetFundedConfig } from '../src/networkConfig.ts';
import { maximumLoss } from '../src/tradeAmounts.ts';

const genesis = 'Abcdefghijkmnopqrstuvwxyz123456789';
const hash = 'a'.repeat(64);
const market: MarketState = {
  status: 'open', sponsor: 'sponsor', closeSlot: 100n, deadline: 250n, sequence: 0n, winner: null
};
const position = { claimed: false, paid: 73n, exposures: [12_000n, 60_000n, 0n, 0n] };

test('funded execution caps trade cost at spend and separates fees and rent from trade loss', () => {
  assert.equal(fundedTradeCap(20_000_000n, 20_000_000n), 20_000_000n);
  assert.equal(fundedTradeCap(20_000_000n, 20_100_000n), 20_100_000n);
  assert.equal(fundedTradeCap(20_000_000n, 21_000_000n), 20_400_000n);
  assert.equal(fundedTradeCap(MAX_U64, MAX_U64), MAX_U64);
  assert.equal(fundedTradeCap(1n, 1n), 1n);
  assert.throws(() => fundedTradeCap(2n, 1n), /exceeds/);

  const cap = fundedTradeCap(20_000_000n, 20_100_000n);
  const fee = 5_000n;
  const rent = 1_677_360n;
  assert.equal(cap + fee + rent, 21_782_360n);
  assert.equal(maximumLoss(cap, [10_000_000n, 20_000_000n]), 10_100_000n);
  assert.equal(maximumLoss(cap, [0n, 20_000_000n]), 20_100_000n);
});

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

test('SOL amounts and seeds use integer lamports without floating point', () => {
  assert.equal(parseSol('1.000000001'), 1_000_000_001n);
  assert.equal(formatSol(1_000_000_001n), '1.000000001 SOL');
  assert.equal(parseSol('18446744073.709551615'), MAX_U64);
  for (const input of ['1.0000000001', '1e8', '-1', '18446744073.709551616']) assert.throws(() => parseSol(input));
  assert.equal(minimumSeed(4), 1_386_294_362n);
  assert.equal(formatSol(-4_000_001n), '-0.004000001 SOL');
  assert.equal(parseSol('.01'), 10_000_000n);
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
  const { before, after } = fundedProbabilities([0n, 0n, 0n, 0n], weights, 20n, 3);
  const deltas = after.map((p, i) => p - before[i]);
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
    max_cost_lamports: 90_000_000n, expires_at_slot: 111n
  });
  assert.deepEqual([...encoded.slice(0, 8)], idl.instructions.find(i => i.name === 'buy_funded_position')?.discriminator);
  assert.equal(encoded.readUInt16LE(10), 6_000);
  assert.equal(BigInt(encoded.readBigUInt64LE(16).toString()), 2n);
  assert.equal(BigInt(encoded.readBigUInt64LE(32).toString()), 111n);
  assert.equal(encoded.length, 40, 'buy carries no sequence number any more');
  const wallet = new PublicKey(idl.address);
  const positionInfo = { market: wallet, trader: wallet, exposures: [20_000n, 12_000n, 0n, 0n], paid_lamports: 90_000_000n, claimed: true };
  const data = encodeAccount('FundedPosition', positionInfo);
  assert.equal(data.length, 113);
  assert.deepEqual(decodeAccount('FundedPosition', data), positionInfo);
  assert.throws(() => decodeAccount('MarketVault', data));
  assert.throws(() => decodeQuote(data));
  assert.throws(() => encodeInstruction('withdraw_funded_excess', { lamports: MAX_U64 + 1n }));
});

test('funded budget sizing uses whole-share program quotes and respects exposure caps', async () => {
  const exactQuote = async (quantity: bigint) => ({ cost: quantity * 3_000_001n, sequence: 12n, expires: 20n });
  assert.equal(maxFundedQuantity([999_980_000n, 0n, 0n, 0n], [10_000, 0, 0, 0]), 2n);
  assert.equal(maxFundedQuantity([1_000_000_000n, 0n, 0n, 0n], [1, 0, 0, 0]), 0n);
  assert.equal(maxFundedQuantity([1_000_000_000n, 0n, 0n, 0n], [0, 10_000, 0, 0]), 1000n);
  assert.equal(await findFundedBudgetQuote(0n, 1000n, 12n, exactQuote), null);
  assert.equal(await findFundedBudgetQuote(3_000_000n, 1000n, 12n, exactQuote), null);
  assert.equal((await findFundedBudgetQuote(9_000_003n, 1000n, 12n, exactQuote))?.quantity, 3n);
  const quote = await findFundedBudgetQuote(10_000_000n, 1000n, 12n, exactQuote);
  assert.deepEqual(quote, { quantity: 3n, quote: await exactQuote(3n) });
  const capped = await findFundedBudgetQuote(MAX_U64, 1000n, 12n, exactQuote);
  assert.deepEqual(capped, { quantity: 1000n, quote: await exactQuote(1000n) });
});

test('funded sizing discards a changed sequence or superseded request', async () => {
  let requests = 0;
  await assert.rejects(findFundedBudgetQuote(100n, 1000n, 3n, async quantity => ({
    cost: quantity, sequence: 3n + BigInt(requests++),
  })), /Another trade changed/);
  const controller = new AbortController();
  await assert.rejects(findFundedBudgetQuote(100n, 1000n, 3n, async quantity => {
    controller.abort();
    return { cost: quantity, sequence: 3n };
  }, controller.signal), { name: 'AbortError' });
});

test('the IDL has no free legacy instructions, no sequence argument, and stable error codes', async () => {
  const { readFileSync } = await import('node:fs');
  const generated = JSON.parse(readFileSync(new URL('../src/fuzzy_markets.json', import.meta.url), 'utf8'));
  const names = generated.instructions.map((item: { name: string }) => item.name);
  for (const removed of ['create_market', 'record_prediction', 'resolve_market']) assert.ok(!names.includes(removed), removed);
  assert.ok(names.includes('buy_funded_position'));
  const buy = generated.instructions.find((item: { name: string }) => item.name === 'buy_funded_position');
  assert.deepEqual(buy.args.map((arg: { name: string }) => arg.name), ['selection', 'max_cost_lamports', 'expires_at_slot']);
  const code = (name: string) => generated.errors.find((item: { name: string }) => item.name === name)?.code;
  // Existing error codes must not move; the new one is appended.
  assert.equal(code('ExposureLimit'), 6100);
  assert.equal(code('StaleQuote'), 6105);
  assert.equal(code('SlippageExceeded'), 6106);
  assert.equal(code('TradingWindowTooLong'), 6115);
  assert.equal(code('SponsorCannotTrade'), 6116);
});

test('the maximum charge allows a 2% price move and never exceeds u64', () => {
  assert.equal(maxCharge(0n), 0n);
  for (const cost of [1n, 7n, 95_348_977n, 1_400_000_000n, MAX_U64 / 2n]) {
    const cap = maxCharge(cost);
    assert.ok(cap > cost, 'always leaves room, even for tiny costs');
    assert.ok(cap * 10_000n >= cost * 10_200n, 'at least 2%');
    assert.ok(cap * 10_000n < cost * 10_200n + 10_000n, 'at most 2% plus one unit of rounding');
  }
  assert.equal(maxCharge(MAX_U64), MAX_U64);
  assert.throws(() => maxCharge(-1n));
});

test('wallet adapter and funded client share one devnet RPC setting', () => {
  const env = {
    VITE_DEVNET_RPC: 'https://devnet.rpc.example.com/?api-key=secret',
    VITE_FUNDED_DEVNET_GENESIS: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1abcdefghijk',
    VITE_FUNDED_DEVNET_PROGRAM_SHA256: hash,
    VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY: 'Abcdefghijkmnopqrstuvwxyz123456789'
  };
  assert.equal(devnetRpc(env), env.VITE_DEVNET_RPC);
  assert.equal(devnetRpc({}), clusterApiUrl('devnet'));
  const config = devnetFundedConfig(env);
  assert.ok(config);
  assert.equal(config.endpoint, devnetRpc(env), 'both clients must use the same endpoint');
  assert.equal(config.network, 'devnet');
});

test('wallet RPC refuses plaintext, credentialed or fragmented endpoints and falls back to devnet', () => {
  // The wallet adapter gets the same transport rules as the funded client: https, a host,
  // no embedded credentials and no fragment. API keys in path/query are still allowed.
  const fallback = clusterApiUrl('devnet');
  for (const rpc of ['http://devnet.rpc.example.com', 'https://user:pass@rpc.example.com',
    'https://rpc.example.com/#frag', 'not a url', '']) {
    assert.equal(devnetRpc({ VITE_DEVNET_RPC: rpc }), fallback, rpc);
  }
  assert.equal(devnetRpc({ VITE_DEVNET_RPC: 'https://devnet.rpc.example.com/?api-key=secret' }),
    'https://devnet.rpc.example.com/?api-key=secret');
  // A rejected wallet endpoint also cannot produce a funded config from this env alone.
  assert.equal(devnetFundedConfig({ VITE_DEVNET_RPC: 'http://devnet.rpc.example.com' }), null);
});

test('devnet funded mode is opt-in and must be pinned to devnet, https, a program hash and an upgrade authority', () => {
  const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1abcdefghijk';
  const authority = 'Abcdefghijkmnopqrstuvwxyz123456789';
  const rpc = 'https://devnet.rpc.example.com/?api-key=secret';
  const ok = devnetConfig(rpc, devnetGenesis, hash.toUpperCase(), authority);
  assert.deepEqual(ok, { network: 'devnet', endpoint: rpc, genesis: devnetGenesis, programSha256: hash, upgradeAuthority: authority });
  assert.ok(devnetConfig('https://api.devnet.solana.com', devnetGenesis, hash, authority));
  const bad = (...args: Array<string | undefined>) => devnetConfig(...(args as [string?, string?, string?, string?]));
  for (const endpoint of ['http://devnet.rpc.example.com', 'https://user:pass@rpc.example.com', 'https://rpc.example.com/#frag', 'not a url', ''])
    assert.equal(bad(endpoint, devnetGenesis, hash, authority), null, endpoint);
  // Mainnet, testnet and any non-devnet genesis are refused, as is a local validator genesis.
  for (const wrong of ['5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpabcdefghijk', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zabcdefghijk', genesis])
    assert.equal(bad(rpc, wrong, hash, authority), null, wrong);
  assert.equal(bad(rpc, devnetGenesis, 'abc', authority), null);
  assert.equal(bad(rpc, devnetGenesis, hash, undefined), null);
  assert.equal(bad(rpc, devnetGenesis, hash, 'not-base58-0OIl'), null);
  assert.equal(bad(undefined, devnetGenesis, hash, authority), null);
  // The strict local mode is unchanged: a public devnet RPC is still refused there.
  assert.equal(localConfig('localhost', rpc, devnetGenesis, hash), null);
});

test('trailing zero padding is ignored when hashing a deployed program', () => {
  assert.deepEqual([...trimTrailingZeros(Uint8Array.of(1, 2, 0, 0))], [1, 2]);
  assert.deepEqual([...trimTrailingZeros(Uint8Array.of(1, 0, 2, 0))], [1, 0, 2]);
  assert.deepEqual([...trimTrailingZeros(Uint8Array.of(0, 0))], []);
  assert.deepEqual([...trimTrailingZeros(Uint8Array.of(7, 8))], [7, 8]);
});
