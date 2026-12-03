import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction
} from '@solana/web3.js';

const idl = JSON.parse(readFileSync(new URL('../src/fuzzy_markets.json', import.meta.url)));
const program = new PublicKey(idl.address);
const artifact = new URL('../target/deploy/fuzzy_markets.so', import.meta.url);
const sponsor = Keypair.generate();
const trader = Keypair.generate();
const otherTrader = Keypair.generate();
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
  sequence = quote.sequence,
  expires = quote.expires
} = {}) {
  return instruction('buy_funded_position',
    [accounts.market, accounts.vault, accounts.position, owner, SystemProgram.programId],
    Buffer.concat([data, integer(cap), integer(sequence), integer(expires)]));
}

function genesisFixture(nonce, sequence, exposure, vaultBalance) {
  const accounts = addresses(nonce);
  function load(address, type, fields, lamports) {
    const discriminator = idl.accounts.find(item => item.name === type).discriminator;
    const data = Buffer.concat([Buffer.from(discriminator), ...fields]);
    const path = join(directory, type + '-' + nonce + '.json');
    writeFileSync(path, JSON.stringify({
      pubkey: address.toBase58(),
      account: { lamports, owner: idl.address, data: [data.toString('base64'), 'base64'], executable: false, rentEpoch: 0 }
    }));
    return ['--account', address.toBase58(), path];
  }
  return [
    ...load(accounts.market, 'FundedMarket', [
      sponsor.publicKey.toBuffer(), integer(nonce), integer(maxU64), integer(sequence),
      integer(exposure), integer(0), integer(0), integer(0), string('Fixture'), labels(['A', 'B', 'C', 'D'])
    ], 10_000_000),
    ...load(accounts.vault, 'MarketVault', [accounts.market.toBuffer()], vaultBalance)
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
    '--bpf-program', idl.address, artifact.pathname,
    ...genesisFixture(80, 0n, 200_000n, 2_000_000),
    ...genesisFixture(81, maxU64, 0n, 1_500_000_000)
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
  for (const owner of [trader, otherTrader]) {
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
  assert.deepEqual(exposures(market.data, 64), exposures(position.data, 72));
  const rent = await connection.getMinimumBalanceForRentExemption(vault.data.length);
  assert.ok(BigInt(vault.lamports - rent) >= 445_000_000n);
});

test('invalid weights, stale sequence, expired quote and maximum cost leave accounts unchanged', async () => {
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
  await expectProgramError(buy(accounts, quote, { data: valid }), 'StaleQuote');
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

  const legacy = Keypair.generate();
  const createLegacy = instruction('create_market', [legacy.publicKey, sponsor.publicKey, SystemProgram.programId],
    Buffer.concat([string('Legacy?'), labels(['Yes', 'No'])]));
  await send([createLegacy], sponsor, legacy);
  const legacyPosition = Keypair.generate();
  await send([instruction('record_prediction', [legacy.publicKey, legacyPosition.publicKey, trader.publicKey, SystemProgram.programId],
    selection([10_000, 0, 0, 0], 10n))], trader, legacyPosition);
  await expectProgramError(buy({ ...accounts, position: legacyPosition.publicKey }, quote), 'AccountDiscriminatorMismatch');
  await send([instruction('resolve_market', [legacy.publicKey, sponsor.publicKey], integer(0, 1))], sponsor);
});

test('rejects an undercollateralized vault and sequence overflow in SBF', async () => {
  for (const [nonce, code] of [[80, 'InsufficientCollateral'], [81, 'ArithmeticOverflow']]) {
    const accounts = addresses(nonce);
    const original = await connection.getBalance(accounts.vault);
    await send([openPosition(accounts.market, accounts.position)], trader);
    const quote = await getQuote(accounts.market);
    await expectProgramError(buy(accounts, quote), code);
    assert.equal(await connection.getBalance(accounts.vault), original);
  }
});
