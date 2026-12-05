import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import { FundedClient } from '../src/funded/client.ts';
import { idl } from '../src/funded/idl.ts';
import { localConfig } from '../src/funded/model.ts';
import {
  existingWallet, fundingTargets, lockJournal, retrySmokeRead, runSmokeBuys, runStep, SmokeJournal, topUp,
  waitForClose, waitForFinality,
} from '../tools/devnet-smoke-state.ts';

function directory(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'fuzzy-smoke-fixture-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

const noCall = async (): Promise<never> => { throw new Error('unexpected call'); };
const attempt = { signature: 'A'.repeat(88), lastValidBlockHeight: 400 };

test('funding budgets the seed, rent, fee count, purchase cap and safety buffers', () => {
  const fee = 5_000n;
  const targets = fundingTargets({ market: 1_635_125n, vault: 432_600n, position: 620_575n }, fee);
  assert.deepEqual(targets, { sponsor: 1_408_377_087n, trader: 105_630_575n });
  assert.equal(targets.sponsor + 2n * targets.trader + 3n * fee, 1_619_653_237n);
  assert.equal(topUp(targets.sponsor, 150_000_000), 1_258_377_087n);
  assert.equal(topUp(targets.trader, 120_000_000), 0n);
});

test('missing signer files never produce replacement identities', t => {
  const path = directory(t);
  for (const name of ['fuzzy-devnet-deploy.json', 'smoke-sponsor.json', 'smoke-winner.json', 'smoke-loser.json']) {
    assert.throws(() => existingWallet(path, name), /is missing/);
    assert.equal(existsSync(join(path, name)), false);
  }
});

test('the canonical client simulates an unsigned quote with the actual trader as fee payer', async t => {
  const config = localConfig('localhost', 'http://127.0.0.1:8899', 'Abcdefghijkmnopqrstuvwxyz123456789', 'a'.repeat(64))!;
  const client = new FundedClient(config);
  const trader = new PublicKey('DnqKbnXnXMvq1X6m2thTGXSbMp59cJvyUsaahnGB9XVw');
  const market = new PublicKey('11111111111111111111111111111111');
  const data = Buffer.alloc(24);
  [25_000_000n, 2n, 120n].forEach((value, index) => data.writeBigUInt64LE(value, index * 8));
  t.mock.method(client.connection, 'simulateTransaction', async (tx: VersionedTransaction, options: unknown) => {
    assert.ok(tx instanceof VersionedTransaction);
    assert.ok(tx.message.staticAccountKeys[0].equals(trader));
    assert.ok(tx.signatures.every(signature => signature.every(byte => byte === 0)));
    assert.deepEqual(options, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    return { value: { err: null, returnData: { programId: idl.address, data: [data.toString('base64'), 'base64'] } } };
  });
  const quote = await client.quote({ address: market }, trader, { quantity: 10n, weights: [10_000, 0, 0, 0] },
    '11111111111111111111111111111111');
  assert.deepEqual(quote, { cost: 25_000_000n, sequence: 2n, expires: 120n });
});

test('resolution waits for the close slot and stops at the deadline or on a timeout', async () => {
  const slots = [118n, 119n, 120n];
  let polls = 0;
  await waitForClose(120n, 200n, async () => slots[polls++], async () => {}, 3);
  assert.equal(polls, 3);
  await assert.rejects(waitForClose(120n, 200n, async () => 200n, noCall, 1), /deadline/);
  await assert.rejects(waitForClose(120n, 200n, async () => 119n, noCall, 1), /has not closed/);
});

test('smoke buys use sequential real selections and stop before the second if the first remains unresolved', async () => {
  const trace: string[] = [];
  await runSmokeBuys(async step => {
    trace.push(step + ' started');
    await Promise.resolve();
    trace.push(step + ' finished');
  });
  assert.deepEqual(trace, ['buy winner started', 'buy winner finished', 'buy loser started', 'buy loser finished']);
  trace.length = 0;
  await assert.rejects(runSmokeBuys(async step => {
    trace.push(step);
    throw new Error('Signature is still pending');
  }), /pending/);
  assert.deepEqual(trace, ['buy winner']);
});

test('transient quote reads retry at most twice and deterministic failures surface immediately', async () => {
  let calls = 0;
  const pause = async () => {};
  assert.equal(await retrySmokeRead(async () => {
    if (++calls === 1) throw new Error('fetch failed');
    return 42n;
  }, pause), 42n);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(retrySmokeRead(async () => { calls++; throw new Error('HTTP 429'); }, pause), /429/);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(retrySmokeRead(async () => { calls++; throw new Error('Market closed at slot 429'); }, noCall), /Market closed/);
  assert.equal(calls, 1);
});

test('close polling and recorded-signature finality recover transient reads without another broadcast', async t => {
  let slotReads = 0;
  const pause = async () => {};
  await waitForClose(120n, 200n, async () => {
    if (++slotReads === 1) throw new Error('getSlot: request timed out');
    return 120n;
  }, pause, 1);
  assert.equal(slotReads, 2);

  const journal = new SmokeJournal(join(directory(t), 'journal.jsonl'), 'identity', () => 1n);
  journal.record({ type: 'pending', step: 'fund loser', attempt });
  let reads = 0;
  await runStep(journal, 'fund loser', noCall, noCall, prior => waitForFinality(prior, async () => {
    if (++reads === 1) throw new Error('429 Too Many Requests');
    return { confirmationStatus: 'finalized', err: null };
  }, noCall, pause, 1));
  assert.equal(journal.entries.get('fund loser')?.state, 'finalized');
  assert.equal(reads, 2);
});

test('the journal records a signature before broadcast and resumes by checking it only', async t => {
  const path = join(directory(t), 'journal.jsonl');
  const first = new SmokeJournal(path, 'identity', () => 123n);
  first.record({ type: 'close', slot: '1200' });
  await assert.rejects(runStep(first, 'fund sponsor',
    async () => ({ attempt, bytes: Uint8Array.of(1) }),
    async () => {
      const reopened = new SmokeJournal(path, 'identity', () => 999n);
      assert.equal(reopened.nonce, 123n);
      assert.equal(reopened.closeSlot, 1200n);
      assert.deepEqual(reopened.entries.get('fund sponsor'), { state: 'pending', attempt });
      throw new Error('Lost connection after send');
    }, async () => 'unknown'), /fund sponsor unknown/);
  const reopened = new SmokeJournal(path, 'identity', () => 999n);
  await runStep(reopened, 'fund sponsor', noCall, noCall, async prior => {
    assert.deepEqual(prior, attempt);
    return 'finalized';
  });
  const completed = new SmokeJournal(path, 'identity', () => 999n);
  await runStep(completed, 'fund sponsor', noCall, noCall, noCall);
});

test('partial completion never replays earlier steps and unresolved signatures remain blocked', async t => {
  const path = join(directory(t), 'journal.jsonl');
  const first = new SmokeJournal(path, 'identity', () => 1n);
  await runStep(first, 'buy winner', async () => null, noCall, noCall);
  first.record({ type: 'pending', step: 'buy loser', attempt });
  const reopened = new SmokeJournal(path, 'identity', () => 2n);
  await runStep(reopened, 'buy winner', noCall, noCall, noCall);
  await assert.rejects(runStep(reopened, 'buy loser', noCall, noCall, async () => 'failed'), /buy loser failed/);
  await assert.rejects(runStep(reopened, 'buy loser', noCall, noCall, async () => 'unknown'), /buy loser unknown/);
  assert.equal(reopened.entries.get('buy loser')?.state, 'pending');
});

test('finality checks expired and ambiguous statuses without authorizing a resend', async () => {
  assert.equal(await waitForFinality(attempt, async () => null, async () => 401, noCall, 1), 'unknown');
  assert.equal(await waitForFinality(attempt, async () => ({ confirmationStatus: 'confirmed', err: null }),
    noCall, noCall, 1), 'unknown');
  assert.equal(await waitForFinality(attempt, async () => ({ confirmationStatus: 'finalized', err: { InstructionError: [] } }),
    noCall, noCall, 1), 'failed');
  let reads = 0;
  assert.equal(await waitForFinality(attempt, async () => ++reads === 1 ? null : { confirmationStatus: 'finalized', err: null },
    async () => 401, noCall, 1), 'finalized');
});

test('journal locking, corruption and a changed identity fail closed', t => {
  const path = join(directory(t), 'journal.jsonl');
  const unlock = lockJournal(path);
  try {
    assert.throws(() => lockJournal(path), /journal lock/);
    new SmokeJournal(path, 'identity', () => 1n);
    assert.throws(() => new SmokeJournal(path, 'another identity', () => 2n), /belongs to another/);
    appendFileSync(path, '{"type":');
    assert.throws(() => new SmokeJournal(path, 'identity', () => 3n), /incomplete/);
  } finally { unlock(); }
});
