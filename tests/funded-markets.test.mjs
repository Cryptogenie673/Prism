import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction
} from '@solana/web3.js';

const idl = JSON.parse(readFileSync(new URL('../src/fuzzy_markets.json', import.meta.url)));
const program = new PublicKey(idl.address);
const artifact = new URL('../target/deploy/fuzzy_markets.so', import.meta.url);
const sponsor = Keypair.generate();
const trader = Keypair.generate();
const otherTrader = Keypair.generate();
const losingTrader = Keypair.generate();
const directory = mkdtempSync(join(tmpdir(), 'fuzzy-funded-tests-'));
const seed = 1_400_000_000n;
const weights = [10_000, 6_000, 2_500, 0];
const quantity = 20n;
const maxU64 = 2n ** 64n - 1n;
let validator;
let validatorLog = '';
let validatorError;
let connection;
let closeSlot;

function integer(value, length = 8) {
  const bytes = Buffer.alloc(length);
  if (length === 8) bytes.writeBigUInt64LE(BigInt(value));
  else bytes.writeUIntLE(Number(value), 0, length);
  return bytes;
}

function string(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([integer(bytes.length, 4), bytes]);
}

function labels(values) {
  return Buffer.concat([integer(values.length, 4), ...values.map(string)]);
}

function selection(values = weights, shares = quantity) {
  return Buffer.concat([...values.map(value => integer(value, 2)), integer(shares)]);
}

function pda(prefix, ...seeds) {
  return PublicKey.findProgramAddressSync([Buffer.from(prefix), ...seeds], program)[0];
}

function addresses(nonce, purchaser = trader.publicKey) {
  const market = pda('funded-market', sponsor.publicKey.toBuffer(), integer(nonce));
  const vault = pda('funded-vault', market.toBuffer());
  const position = pda('funded-position', market.toBuffer(), purchaser.toBuffer());
  return { market, vault, position };
}

function instruction(name, keys, data = Buffer.alloc(0)) {
  const definition = idl.instructions.find(item => item.name === name);
  assert.equal(keys.length, definition.accounts.length);
  return new TransactionInstruction({
    programId: program,
    keys: definition.accounts.map((account, i) => ({
      pubkey: keys[i],
      isSigner: Boolean(account.signer),
      isWritable: Boolean(account.writable)
    })),
    data: Buffer.concat([Buffer.from(definition.discriminator), data])
  });
}

function createMarket(nonce, seedLamports = seed, outcomes = ['A', 'B', 'C', 'D'], close = closeSlot) {
  const { market, vault } = addresses(nonce);
  return instruction('create_funded_market', [market, vault, sponsor.publicKey, SystemProgram.programId],
    Buffer.concat([integer(nonce), string('Which outcome wins?'), labels(outcomes), integer(close), integer(seedLamports)]));
}

function openPosition(market, position, owner = trader.publicKey) {
  return instruction('open_funded_position', [market, position, owner, SystemProgram.programId]);
}

function buy(accounts, quote, {
  owner = trader.publicKey,
  data = selection(),
  cap = quote.cost,
  expires = quote.expires
} = {}) {
  return instruction('buy_funded_position',
    [accounts.market, accounts.vault, accounts.position, owner, SystemProgram.programId],
    Buffer.concat([data, integer(cap), integer(expires)]));
}

function genesisFixture(nonce, {
  sequence = 0n, exposures = [0n, 0n, 0n, 0n], vaultBalance = 1_500_000_000,
  close = maxU64, deadline = maxU64, totalPaid = 0n, status = 0, remaining = 0n, positions = []
} = {}) {
  const accounts = addresses(nonce);
  function load(address, type, fields, lamports) {
    const discriminator = idl.accounts.find(item => item.name === type).discriminator;
    const data = Buffer.concat([Buffer.from(discriminator), ...fields]);
    const path = join(directory, address.toBase58() + '.json');
    writeFileSync(path, JSON.stringify({
      pubkey: address.toBase58(),
      account: { lamports, owner: idl.address, data: [data.toString('base64'), 'base64'], executable: false, rentEpoch: 0 }
    }));
    return ['--account', address.toBase58(), path];
  }
  return [
    ...load(accounts.market, 'FundedMarket', [
      sponsor.publicKey.toBuffer(), integer(nonce), integer(close), integer(sequence),
      ...exposures.map(amount => integer(amount)), string('Fixture'), labels(['A', 'B', 'C', 'D']),
      integer(deadline), integer(status, 1), integer(0, 1), Buffer.alloc(32), integer(totalPaid), integer(remaining)
    ], 10_000_000),
    ...load(accounts.vault, 'MarketVault', [accounts.market.toBuffer()], vaultBalance),
    ...positions.flatMap(({ owner, paid, weights }) => load(
      addresses(nonce, owner.publicKey).position, 'FundedPosition', [
        accounts.market.toBuffer(), owner.publicKey.toBuffer(), ...weights.map(amount => integer(amount)),
        integer(paid), integer(0, 1)
      ], 10_000_000
    ))
  ];
}

async function availablePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

before(async () => {
  assert.ok(existsSync(artifact), 'Build target/deploy/fuzzy_markets.so before running funded integration tests');
  const rpcPort = await availablePort();
  connection = new Connection('http://127.0.0.1:' + rpcPort, 'confirmed');
  validator = spawn('solana-test-validator', [
    '--ledger', join(directory, 'ledger'),
    '--bind-address', '127.0.0.1',
    '--rpc-port', String(rpcPort),
    '--gossip-port', String(await availablePort()),
    '--faucet-port', String(await availablePort()),
    '--mint', sponsor.publicKey.toBase58(),
    '--bpf-program', idl.address, fileURLToPath(artifact),
    ...genesisFixture(80, { exposures: [200_000n, 0n, 0n, 0n], vaultBalance: 2_000_000 }),
    ...genesisFixture(81, { sequence: maxU64 }),
    ...genesisFixture(82, {
      sequence: 3n, exposures: [200_000n, 190_000n, 50_000n, 0n],
      close: 0n, deadline: 1n, totalPaid: 128_765_433n, positions: [
        { owner: trader, paid: 95_348_976n, weights: [200_000n, 120_000n, 50_000n, 0n] },
        { owner: otherTrader, paid: 33_416_457n, weights: [0n, 70_000n, 0n, 0n] }
      ]
    }),
    ...genesisFixture(83, {
      status: 2, totalPaid: 10_000_000n, remaining: 10_000_000n, vaultBalance: 2_000_000,
      positions: [{ owner: trader, paid: 100_000n, weights: [0n, 0n, 0n, 0n] }]
    }),
    ...genesisFixture(84, { totalPaid: 20_000_000n, vaultBalance: 2_000_000 }),
    ...genesisFixture(85, {
      sequence: 1n, close: 0n, deadline: 1n, totalPaid: 10_000_000n,
      exposures: [10_000n, 10_000n, 10_000n, 10_000n], vaultBalance: 2_000_000,
      positions: [{ owner: trader, paid: 10_000_000n, weights: [10_000n, 10_000n, 10_000n, 10_000n] }]
    })
  ]);
  validator.on('error', error => { validatorError = error; });
  for (const stream of [validator.stdout, validator.stderr]) {
    stream.on('data', bytes => { validatorLog = (validatorLog + bytes).slice(-12_000); });
  }
  const deadline = Date.now() + 45_000;
  while (true) {
    if (validatorError || validator.exitCode !== null || Date.now() > deadline) {
      const ledgerLog = join(directory, 'ledger', 'validator.log');
      const details = existsSync(ledgerLog) ? readFileSync(ledgerLog, 'utf8').slice(-8_000) : '';
      throw new Error('Local validator did not start: ' + (validatorError ?? validatorLog) + details);
    }
    try {
      assert.ok(await connection.getBalance(sponsor.publicKey) > 100_000_000_000);
      break;
    } catch {
      await delay(300);
    }
  }
  for (const owner of [trader, otherTrader, losingTrader]) {
    await send([SystemProgram.transfer({
      fromPubkey: sponsor.publicKey, toPubkey: owner.publicKey, lamports: 30_000_000_000
    })], sponsor);
  }
  closeSlot = BigInt(await connection.getSlot()) + 10_000n;
}, { timeout: 60_000 });

after(async () => {
  if (validator?.pid && validator.exitCode === null && validator.signalCode === null) {
    const exited = once(validator, 'exit');
    validator.kill('SIGTERM');
    const killTimer = setTimeout(() => validator.kill('SIGKILL'), 3_000);
    try {
      await exited;
    } finally {
      clearTimeout(killTimer);
    }
  }
  rmSync(directory, { recursive: true, force: true });
});

async function signedTransaction(instructions, signers) {
  const { blockhash } = await connection.getLatestBlockhash();
  const transaction = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: blockhash }).add(...instructions);
  transaction.sign(...signers);
  return transaction;
}

async function send(instructions, ...signers) {
  const transaction = await signedTransaction(instructions, signers);
  const signature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: true, preflightCommitment: 'confirmed' });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const { value: [status] } = await connection.getSignatureStatuses([signature]);
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
      assert.equal(status.err, null, 'Transaction failed: ' + JSON.stringify(status.err));
      return signature;
    }
    await delay(150);
  }
  throw new Error('Local transaction confirmation timed out');
}

async function simulate(ix, signer = trader) {
  return (await connection.simulateTransaction(new Transaction({ feePayer: signer.publicKey }).add(ix), [signer])).value;
}

async function expectProgramError(ix, name, signer = trader) {
  const result = await simulate(ix, signer);
  assert.ok(result.err, 'Instruction unexpectedly succeeded');
  assert.match(result.logs.join('\n'), new RegExp('Error Code: ' + name + '\\.'));
  const entry = idl.errors.find(item => item.name === name);
  if (entry) assert.equal(result.err.InstructionError[1].Custom, entry.code);
}

async function getQuote(market, data = selection()) {
  const result = await simulate(instruction('quote_funded_buy', [market], data));
  assert.equal(result.err, null, result.logs.join('\n'));
  assert.equal(result.returnData.programId, idl.address);
  const bytes = Buffer.from(result.returnData.data[0], 'base64');
  return { cost: bytes.readBigUInt64LE(0), sequence: bytes.readBigUInt64LE(8), expires: bytes.readBigUInt64LE(16) };
}

function exposures(buffer, offset) {
  return Array.from({ length: 4 }, (_, i) => buffer.readBigUInt64LE(offset + i * 8));
}

test('seed requirement, isolated vaults and atomic rollback on initialization failure', async () => {
  const lowSeed = createMarket(1, 1_386_294_361n);
  await expectProgramError(lowSeed, 'InsufficientCollateral', sponsor);
  await assert.rejects(send([lowSeed], sponsor));
  const failed = addresses(1);
  assert.equal(await connection.getAccountInfo(failed.market), null);
  assert.equal(await connection.getAccountInfo(failed.vault), null);
  const distantClose = BigInt(await connection.getSlot()) + 7_777_000n;
  await expectProgramError(createMarket(1, seed, ['A', 'B'], distantClose), 'TradingWindowTooLong', sponsor);
  await expectProgramError(createMarket(1, seed, ['A', 'B'], maxU64), 'ArithmeticOverflow', sponsor);

  await send([createMarket(2), createMarket(3, 693_147_181n, ['Yes', 'No'])], sponsor);
  const vaults = await Promise.all([2, 3].map(nonce => connection.getAccountInfo(addresses(nonce).vault)));
  for (const [index, vault] of vaults.entries()) {
    assert.ok(vault.owner.equals(program));
    assert.deepEqual(vault.data.subarray(8, 40), addresses(index + 2).market.toBuffer());
  }
  const rent = await connection.getMinimumBalanceForRentExemption(vaults[0].data.length);
  assert.equal(BigInt(vaults[0].lamports - rent), seed);
  assert.equal(vaults[1].lamports - rent, 693_147_181);
});

test('weighted purchases transfer quoted SOL and accumulate positions while preserving solvency', async () => {
  await send([createMarket(4)], sponsor);
  const accounts = addresses(4);
  const originalBalance = await connection.getBalance(accounts.vault);
  const originalQuote = await getQuote(accounts.market);
  assert.ok(originalQuote.cost >= 95_348_976n && originalQuote.cost <= 95_348_978n);
  await send([openPosition(accounts.market, accounts.position), buy(accounts, originalQuote)], trader);
  const first = await connection.getAccountInfo(accounts.position);
  assert.deepEqual(exposures(first.data, 72), [200_000n, 120_000n, 50_000n, 0n]);
  assert.equal(BigInt(await connection.getBalance(accounts.vault) - originalBalance), originalQuote.cost);

  const second = await getQuote(accounts.market, selection([7_000, 1_000, 1_000, 1_000], 35n));
  const purchase = buy(accounts, second, { data: selection([7_000, 1_000, 1_000, 1_000], 35n) });
  const measured = await simulate(purchase);
  assert.equal(measured.err, null, measured.logs.join('\n'));
  assert.ok(measured.unitsConsumed < 200_000, 'Buy must fit a default instruction budget');
  console.log('Measured weighted SBF buy:', measured.unitsConsumed, 'compute units');
  await send([purchase], trader);
  const [market, vault, position] = await connection.getMultipleAccountsInfo([accounts.market, accounts.vault, accounts.position]);
  assert.equal(market.data.readBigUInt64LE(56), 2n);
  assert.deepEqual(exposures(position.data, 72), [445_000n, 155_000n, 85_000n, 35_000n]);
  assert.equal(position.data.readBigUInt64LE(104), originalQuote.cost + second.cost);
  assert.equal(fundedLifecycle(market.data).totalPaid, originalQuote.cost + second.cost);
  assert.deepEqual(exposures(market.data, 64), exposures(position.data, 72));
  const rent = await connection.getMinimumBalanceForRentExemption(vault.data.length);
  assert.ok(BigInt(vault.lamports - rent) >= 445_000_000n);
});

test('invalid weights, expired quote, moved price and maximum cost leave accounts unchanged', async () => {
  await send([createMarket(5, seed, ['Yes', 'No'])], sponsor);
  const accounts = addresses(5);
  const valid = selection([10_000, 6_000, 0, 0]);
  const quote = await getQuote(accounts.market, valid);

  await assert.rejects(send([
    openPosition(accounts.market, accounts.position),
    buy(accounts, quote, { cap: quote.cost - 1n, data: valid })
  ], trader));
  assert.equal(await connection.getAccountInfo(accounts.position), null);

  await send([openPosition(accounts.market, accounts.position)], trader);
  const vaultBalance = await connection.getBalance(accounts.vault);
  await expectProgramError(buy(accounts, quote, { data: selection([0, 0, 0, 0]) }), 'InvalidWeights');
  await expectProgramError(buy(accounts, quote, { data: selection([10_001, 0, 0, 0]) }), 'InvalidWeights');
  await expectProgramError(buy(accounts, quote, { data: selection([0, 0, 1, 0]) }), 'InvalidWeights');
  await expectProgramError(buy(accounts, quote, { data: selection([1, 0, 0, 0], maxU64) }), 'InvalidQuantity');
  await expectProgramError(buy(accounts, quote, { data: valid, expires: 0n }), 'InvalidQuoteExpiry');
  await expectProgramError(buy(accounts, quote, { data: valid, expires: maxU64 }), 'InvalidQuoteExpiry');
  await expectProgramError(buy(accounts, quote, { data: valid, cap: quote.cost - 1n }), 'SlippageExceeded');
  assert.equal(await connection.getBalance(accounts.vault), vaultBalance);
  await send([buy(accounts, quote, { data: valid })], trader);
  // The same quote reused after another purchase is now too cheap: a price error, not a stale-sequence error.
  await expectProgramError(buy(accounts, quote, { data: valid }), 'SlippageExceeded');
});

test('rejects forged trader signatures, cross-market accounts and legacy accounts', async () => {
  await send([createMarket(6), createMarket(7)], sponsor);
  const accounts = addresses(6);
  const other = addresses(7);
  await send([openPosition(accounts.market, accounts.position), openPosition(other.market, other.position)], trader);
  const quote = await getQuote(accounts.market);
  await expectProgramError(buy({ ...accounts, vault: other.vault }, quote), 'ConstraintSeeds');
  await expectProgramError(buy({ ...accounts, position: other.position }, quote), 'ConstraintSeeds');
  await expectProgramError(buy(accounts, quote, { owner: otherTrader.publicKey }), 'ConstraintSeeds', otherTrader);
  const forged = buy(accounts, quote);
  forged.keys[3].isSigner = false;
  await expectProgramError(forged, 'AccountNotSigner', otherTrader);

  // The unpaid legacy instructions and their accounts were removed from the program and the IDL.
  const names = idl.instructions.map(item => item.name);
  for (const removed of ['create_market', 'record_prediction', 'resolve_market']) assert.ok(!names.includes(removed), removed);
  assert.deepEqual(idl.accounts.map(item => item.name).sort(), ['FundedMarket', 'FundedPosition', 'MarketVault']);
});

test('rejects an undercollateralized vault and sequence overflow in SBF', async () => {
  for (const [nonce, code] of [[80, 'InsufficientCollateral'], [81, 'ArithmeticOverflow'], [84, 'InsufficientCollateral']]) {
    const accounts = addresses(nonce);
    const original = await connection.getBalance(accounts.vault);
    await send([openPosition(accounts.market, accounts.position)], trader);
    const quote = await getQuote(accounts.market);
    await expectProgramError(buy(accounts, quote), code);
    assert.equal(await connection.getBalance(accounts.vault), original);
  }
});

function fundedLifecycle(data) {
  let cursor = 96;
  cursor += 4 + data.readUInt32LE(cursor);
  const outcomeCount = data.readUInt32LE(cursor);
  cursor += 4;
  for (let j = 0; j < outcomeCount; j++) cursor += 4 + data.readUInt32LE(cursor);
  const deadline = data.readBigUInt64LE(cursor);
  cursor += 8;
  const status = data[cursor++];
  const winner = data[cursor++] === 1 ? data[cursor++] : null;
  const evidence = data.subarray(cursor, cursor + 32);
  cursor += 32;
  return { deadline, status, winner, evidence, totalPaid: data.readBigUInt64LE(cursor), remaining: data.readBigUInt64LE(cursor + 8) };
}

async function marketLifecycle(market) {
  return fundedLifecycle((await connection.getAccountInfo(market)).data);
}

function resolve(accounts, winner = 1, actor = sponsor.publicKey, evidence = Buffer.alloc(32, 7)) {
  return instruction('resolve_funded_market', [accounts.market, accounts.vault, actor],
    Buffer.concat([integer(winner, 1), evidence]));
}

function cancel(accounts, actor = sponsor.publicKey) {
  return instruction('cancel_funded_market', [accounts.market, accounts.vault, actor]);
}

function claim(accounts, owner = trader.publicKey) {
  return instruction('claim_funded_position', [accounts.market, accounts.vault, accounts.position, owner]);
}

function withdraw(accounts, amount, recipient = sponsor.publicKey) {
  return instruction('withdraw_funded_excess', [accounts.market, accounts.vault, recipient], integer(amount));
}

async function vaultSpendable(vault) {
  const account = await connection.getAccountInfo(vault);
  const rent = await connection.getMinimumBalanceForRentExemption(account.data.length);
  return BigInt(account.lamports - rent);
}

async function waitForSlot(slot) {
  const deadline = Date.now() + 35_000;
  while (BigInt(await connection.getSlot()) < slot) {
    assert.ok(Date.now() < deadline, 'Local validator did not reach the close slot');
    await delay(250);
  }
}

test('two wallets quoted at the same moment both succeed when each allows for price movement', async () => {
  // Regression: a buy used to be rejected (StaleQuote) whenever anyone else traded after the quote was taken.
  // Two honest users on one market would collide. Price protection is max_cost, not a global sequence number.
  await send([createMarket(13)], sponsor);
  const accounts = [addresses(13), addresses(13, otherTrader.publicKey)];
  const owners = [trader, otherTrader];
  const quote = await getQuote(accounts[0].market);
  const cap = quote.cost * 2n;
  for (const [i, { market, position, vault }] of accounts.entries()) {
    const owner = owners[i].publicKey;
    await send([openPosition(market, position, owner), buy({ market, position, vault }, quote, { owner, cap })], owners[i]);
  }
  const [paidFirst, paidSecond] = await Promise.all(accounts.map(async ({ position }) =>
    (await connection.getAccountInfo(position)).data.readBigUInt64LE(104)));
  assert.equal(paidFirst, quote.cost);
  assert.ok(paidSecond > paidFirst && paidSecond <= cap, 'the second buyer pays the moved price, within the allowed maximum');
  assert.equal((await marketLifecycle(accounts[0].market)).totalPaid, paidFirst + paidSecond);
  assert.equal(await vaultSpendable(accounts[0].vault), seed + paidFirst + paidSecond);

  // With no cushion at all, the old quote is simply too cheap now: a price error, not a stale-quote error.
  const late = addresses(13, losingTrader.publicKey);
  await send([openPosition(late.market, late.position, losingTrader.publicKey)], losingTrader);
  await expectProgramError(buy(late, quote, { owner: losingTrader.publicKey }), 'SlippageExceeded', losingTrader);
});

test('the sponsor cannot buy in their own market', async () => {
  await send([createMarket(14)], sponsor);
  const own = addresses(14, sponsor.publicKey);
  await send([openPosition(own.market, own.position, sponsor.publicKey)], sponsor);
  const quote = await getQuote(own.market);
  await expectProgramError(buy(own, quote, { owner: sponsor.publicKey }), 'SponsorCannotTrade', sponsor);
  assert.equal((await marketLifecycle(own.market)).totalPaid, 0n);
});

test('authorized resolution pays weighted, standard and losing positions once and protects winning liabilities', async () => {
  const accounts = addresses(10);
  const standard = addresses(10, otherTrader.publicKey);
  const losing = addresses(10, losingTrader.publicKey);
  const close = BigInt(await connection.getSlot()) + 35n;
  await send([createMarket(10, seed, ['A', 'B', 'C', 'D'], close)], sponsor);
  const weightedQuote = await getQuote(accounts.market);
  await send([openPosition(accounts.market, accounts.position), buy(accounts, weightedQuote)], trader);
  const standardData = selection([0, 10_000, 0, 0], 7n);
  const standardQuote = await getQuote(accounts.market, standardData);
  await send([openPosition(standard.market, standard.position, otherTrader.publicKey),
    buy(standard, standardQuote, { owner: otherTrader.publicKey, data: standardData })], otherTrader);
  const losingData = selection([0, 0, 10_000, 0], 3n);
  const losingQuote = await getQuote(accounts.market, losingData);
  await send([openPosition(losing.market, losing.position, losingTrader.publicKey),
    buy(losing, losingQuote, { owner: losingTrader.publicKey, data: losingData })], losingTrader);

  await expectProgramError(resolve(accounts), 'OutsideResolutionWindow', sponsor);
  await expectProgramError(cancel(accounts), 'CancellationUnavailable', sponsor);
  await expectProgramError(claim(accounts), 'MarketNotFinalized');
  await expectProgramError(withdraw(accounts, 1n), 'MarketNotFinalized', sponsor);
  await waitForSlot(close);
  await expectProgramError(resolve(accounts, 1, trader.publicKey), 'UnauthorizedMarketAuthority');
  await expectProgramError(resolve(accounts, 4), 'InvalidWinner', sponsor);
  await expectProgramError(resolve(accounts, 1, sponsor.publicKey, Buffer.alloc(32)), 'MissingResolutionEvidence', sponsor);
  await expectProgramError(buy(accounts, losingQuote), 'MarketClosed');
  await send([resolve(accounts)], sponsor);
  const resolved = await marketLifecycle(accounts.market);
  assert.equal(resolved.deadline, close + 216_000n);
  assert.equal(resolved.winner, 1);
  assert.equal(resolved.status, 1);
  assert.deepEqual(resolved.evidence, Buffer.alloc(32, 7));
  assert.equal(resolved.totalPaid, weightedQuote.cost + standardQuote.cost + losingQuote.cost);
  assert.equal(resolved.remaining, 190_000_000n);
  await expectProgramError(resolve(accounts), 'MarketFinalized', sponsor);
  await expectProgramError(claim(accounts, otherTrader.publicKey), 'ConstraintSeeds', otherTrader);
  await expectProgramError(withdraw(accounts, 1n, otherTrader.publicKey), 'ConstraintHasOne', otherTrader);
  await expectProgramError(withdraw(accounts, 0n), 'InvalidWithdrawalAmount', sponsor);
  const excess = (await vaultSpendable(accounts.vault)) - resolved.remaining;
  await expectProgramError(withdraw(accounts, excess + 1n), 'InsufficientCollateral', sponsor);
  await send([withdraw(accounts, excess)], sponsor);
  assert.equal(await vaultSpendable(accounts.vault), resolved.remaining);

  const original = await connection.getBalance(trader.publicKey);
  const claims = await Promise.allSettled([
    send([claim(accounts)], sponsor, trader),
    send([claim(accounts)], otherTrader, trader)
  ]);
  assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(await connection.getBalance(trader.publicKey) - original, 120_000_000);
  assert.equal((await marketLifecycle(accounts.market)).remaining, 70_000_000n);
  await expectProgramError(claim(accounts), 'PositionAlreadyClaimed');

  const beforeLoser = await connection.getBalance(losingTrader.publicKey);
  await send([claim(losing, losingTrader.publicKey)], sponsor, losingTrader);
  assert.equal(await connection.getBalance(losingTrader.publicKey), beforeLoser);
  assert.equal((await marketLifecycle(accounts.market)).remaining, 70_000_000n);
  await expectProgramError(claim(losing, losingTrader.publicKey), 'PositionAlreadyClaimed', losingTrader);
  const beforeStandard = await connection.getBalance(otherTrader.publicKey);
  await send([claim(standard, otherTrader.publicKey)], sponsor, otherTrader);
  assert.equal(await connection.getBalance(otherTrader.publicKey) - beforeStandard, 70_000_000);
  assert.equal(await vaultSpendable(accounts.vault), 0n);
  assert.equal(await connection.getBalance(accounts.vault), await connection.getMinimumBalanceForRentExemption(40));
}, { timeout: 70_000 });

test('permissionless expiry refunds each exact recorded payment and reserves all other refunds', async () => {
  // Genesis fixtures start after the production resolution window so the test can exercise expiry.
  const accounts = addresses(82);
  const standard = addresses(82, otherTrader.publicKey);
  await expectProgramError(resolve(accounts), 'OutsideResolutionWindow', sponsor);
  await send([cancel(accounts, losingTrader.publicKey)], losingTrader);
  const cancelled = await marketLifecycle(accounts.market);
  assert.equal(cancelled.status, 2);
  assert.equal(cancelled.winner, null);
  assert.equal(cancelled.remaining, 128_765_433n);
  await expectProgramError(cancel(accounts), 'MarketFinalized', sponsor);
  const excess = (await vaultSpendable(accounts.vault)) - cancelled.remaining;
  await expectProgramError(withdraw(accounts, excess + 1n), 'InsufficientCollateral', sponsor);
  await send([withdraw(accounts, excess)], sponsor);

  const otherBefore = await connection.getBalance(otherTrader.publicKey);
  await send([claim(standard, otherTrader.publicKey)], sponsor, otherTrader);
  assert.equal(await connection.getBalance(otherTrader.publicKey) - otherBefore, 33_416_457);
  assert.equal(await vaultSpendable(accounts.vault), 95_348_976n);
  await expectProgramError(withdraw(accounts, 1n), 'InsufficientCollateral', sponsor);
  const traderBefore = await connection.getBalance(trader.publicKey);
  await send([claim(accounts)], sponsor, trader);
  assert.equal(await connection.getBalance(trader.publicKey) - traderBefore, 95_348_976);
  await expectProgramError(claim(accounts), 'PositionAlreadyClaimed');
  assert.equal(await vaultSpendable(accounts.vault), 0n);
  assert.equal((await marketLifecycle(accounts.market)).remaining, 0n);
});

test('sponsor can cancel an empty market and terminal deficits fail closed', async () => {
  await send([createMarket(11)], sponsor);
  const empty = addresses(11);
  await expectProgramError(cancel(empty, trader.publicKey), 'CancellationUnavailable');
  await send([cancel(empty)], sponsor);
  await expectProgramError(instruction('quote_funded_buy', [empty.market], selection()), 'MarketClosed');
  await expectProgramError(openPosition(empty.market, empty.position), 'MarketClosed');
  await send([withdraw(empty, seed)], sponsor);
  assert.equal(await vaultSpendable(empty.vault), 0n);

  const insolvent = addresses(83);
  const balance = await connection.getBalance(insolvent.vault);
  await expectProgramError(claim(insolvent), 'InsufficientCollateral');
  await expectProgramError(withdraw(insolvent, 1n), 'InsufficientCollateral', sponsor);
  assert.equal(await connection.getBalance(insolvent.vault), balance);
  assert.equal((await marketLifecycle(insolvent.market)).remaining, 10_000_000n);
  assert.equal((await connection.getAccountInfo(insolvent.position)).data[112], 0);
});

test('an underfunded market cannot finalize until a top-up restores full coverage', async () => {
  const accounts = addresses(85);
  const permissionlessCancel = cancel(accounts, otherTrader.publicKey);
  await expectProgramError(permissionlessCancel, 'InsufficientCollateral', otherTrader);
  assert.equal((await marketLifecycle(accounts.market)).status, 0);

  const deficit = 10_000_000n - await vaultSpendable(accounts.vault);
  await send([SystemProgram.transfer({
    fromPubkey: sponsor.publicKey, toPubkey: accounts.vault, lamports: deficit
  })], sponsor);
  await send([permissionlessCancel], otherTrader);
  assert.equal((await marketLifecycle(accounts.market)).remaining, 10_000_000n);
  await send([claim(accounts)], sponsor, trader);
  assert.equal(await vaultSpendable(accounts.vault), 0n);
});
