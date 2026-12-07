import { appendFileSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Keypair } from '@solana/web3.js';
import { LAMPORTS_PER_SHARE, minimumSeed, spendableRpcLamports } from '../src/funded/model.ts';

export const OUTCOMES = ['A', 'B', 'C', 'D'];
export const QUANTITY = 10n;
export const TRADE_CAP = QUANTITY * LAMPORTS_PER_SHARE;
export const TRADING_SLOTS = 240n;
export const SPONSOR_BUFFER = 20_000_000n;
export const TRADER_BUFFER = 5_000_000n;

export class SmokeError extends Error {}

export function existingWallet(directory: string, filename: string) {
  try {
    const path = join(directory, filename);
    const file = lstatSync(path);
    if (!file.isFile() || (process.platform !== 'win32' &&
        ((file.mode & 0o077) !== 0 || file.uid !== process.getuid?.()))) {
      throw new Error();
    }
    const key: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(key) || key.length !== 64 ||
        !key.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) throw new Error();
    return Keypair.fromSecretKey(Uint8Array.from(key));
  } catch {
    throw new SmokeError(filename + ' is missing, invalid, or lacks owner-only access.');
  }
}

export function fundingTargets(rent: { market: bigint; vault: bigint; position: bigint }, fee: bigint) {
  return {
    sponsor: minimumSeed(OUTCOMES.length) + rent.market + rent.vault + 3n * fee + SPONSOR_BUFFER,
    trader: TRADE_CAP + rent.position + 2n * fee + TRADER_BUFFER,
  };
}

export function topUp(target: bigint, balance: number) {
  const available = spendableRpcLamports(balance);
  return available < target ? target - available : 0n;
}

export const steps = [
  'fund sponsor', 'fund winner', 'fund loser', 'create market', 'buy winner', 'buy loser',
  'resolve market', 'claim winner', 'claim loser', 'withdraw excess',
] as const;
export type Step = typeof steps[number];

export interface Attempt {
  signature: string;
  lastValidBlockHeight: number;
}
type Entry = { state: 'pending' | 'finalized'; attempt: Attempt } | { state: 'skipped' };
type Event =
  | { type: 'header'; version: 1; identity: string; nonce: string }
  | { type: 'close'; slot: string }
  | { type: 'pending'; step: Step; attempt: Attempt }
  | { type: 'finalized' | 'skipped'; step: Step };

export function lockJournal(path: string) {
  const lock = path + '.lock';
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new SmokeError('Cannot acquire the journal lock. Check its directory and confirm no other smoke process is running.');
  }
  return () => rmdirSync(lock);
}

export class SmokeJournal {
  readonly path: string;
  readonly nonce: bigint;
  closeSlot: bigint | undefined;
  readonly entries = new Map<Step, Entry>();

  constructor(path: string, identity: string, nonce: () => bigint) {
    this.path = path;
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const header: Event = { type: 'header', version: 1, identity, nonce: nonce().toString() };
      text = JSON.stringify(header) + '\n';
      writeFileSync(path, text, { flag: 'wx', mode: 0o600, flush: true });
      if (process.platform !== 'win32') {
        const parent = openSync(dirname(path), 'r');
        try { fsyncSync(parent); } finally { closeSync(parent); }
      }
    }
    try {
      if (!text.endsWith('\n')) throw new Error();
      const [header, ...events] = text.trimEnd().split('\n').map(line => JSON.parse(line) as Event);
      if (header?.type !== 'header' || header.version !== 1 || header.identity !== identity ||
          !/^\d{1,20}$/.test(header.nonce)) throw new Error();
      this.nonce = BigInt(header.nonce);
      if (this.nonce > (1n << 64n) - 1n) throw new Error();
      for (const event of events) this.apply(event);
    } catch {
      throw new SmokeError('The journal is incomplete, invalid, or belongs to another set of wallets or program. Preserve it and investigate before continuing.');
    }
  }

  private apply(event: Event) {
    if (event.type === 'close') {
      if (this.closeSlot !== undefined || !/^[1-9]\d{0,19}$/.test(event.slot)) throw new Error();
      this.closeSlot = BigInt(event.slot);
      return;
    }
    if (event.type === 'header' || !steps.includes(event.step)) throw new Error();
    const previous = this.entries.get(event.step);
    if (event.type === 'pending' && !previous && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(event.attempt.signature) &&
        Number.isSafeInteger(event.attempt.lastValidBlockHeight) && event.attempt.lastValidBlockHeight > 0) {
      this.entries.set(event.step, { state: 'pending', attempt: event.attempt });
    } else if (event.type === 'finalized' && previous?.state === 'pending') {
      this.entries.set(event.step, { state: 'finalized', attempt: previous.attempt });
    } else if (event.type === 'skipped' && !previous) {
      this.entries.set(event.step, { state: 'skipped' });
    } else {
      throw new Error();
    }
  }

  record(event: Exclude<Event, { type: 'header' }>) {
    this.apply(event);
    appendFileSync(this.path, JSON.stringify(event) + '\n', { flush: true });
  }
}

interface TransactionStatus {
  confirmationStatus?: string | null;
  err: unknown;
}

export async function retrySmokeRead<T>(read: () => Promise<T>, pause = () => delay(750)): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      const transient = /fetch failed|failed to fetch|network request failed|timed?\s*out|timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|node is unhealthy|too many requests/i.test(detail)
        || /(?:^|\bHTTP\s+|\bstatus\s+)(?:429|502|503|504)\b/i.test(detail);
      if (!transient || attempt === 3) throw error;
      await pause();
    }
  }
}

export async function runSmokeBuys(buy: (step: 'buy winner' | 'buy loser') => Promise<void>) {
  // Resume from the journal after each finalized purchase before quoting the next one.
  await buy('buy winner');
  await buy('buy loser');
}

export async function waitForFinality(attempt: Attempt, read: () => Promise<TransactionStatus | null>,
  height: () => Promise<number>, pause = () => delay(2_000), checks = 45) {
  for (let i = 0; i < checks; i++) {
    const status = await retrySmokeRead(read, pause);
    if (status?.confirmationStatus === 'finalized') return status.err ? 'failed' : 'finalized';
    if (!status && await retrySmokeRead(height, pause) > attempt.lastValidBlockHeight) {
      // The history may have changed since the first read. An absent result still proves nothing.
      const latest = await retrySmokeRead(read, pause);
      if (latest?.confirmationStatus === 'finalized') return latest.err ? 'failed' : 'finalized';
      if (!latest) return 'unknown';
    }
    if (i + 1 < checks) await pause();
  }
  return 'unknown';
}

export async function waitForClose(close: bigint, deadline: bigint, readSlot: () => Promise<bigint>,
  pause = () => delay(2_000), checks = 180) {
  for (let i = 0; i < checks; i++) {
    const slot = await retrySmokeRead(readSlot, pause);
    if (slot >= deadline) throw new SmokeError('The resolution deadline has passed. Preserve the journal for manual recovery.');
    if (slot >= close) return;
    if (i + 1 < checks) await pause();
  }
  throw new SmokeError('The market has not closed yet. Resume with the same journal.');
}

export async function runStep(
  journal: SmokeJournal, step: Step, prepare: () => Promise<{ attempt: Attempt; bytes: Uint8Array } | null>,
  broadcast: (bytes: Uint8Array) => Promise<unknown>, confirm: (attempt: Attempt) => Promise<'finalized' | 'failed' | 'unknown'>,
) {
  const previous = journal.entries.get(step);
  if (previous?.state === 'skipped' || previous?.state === 'finalized') return;
  let attempt: Attempt;
  if (previous?.state === 'pending') {
    attempt = previous.attempt;
  } else {
    const signed = await prepare();
    if (!signed) {
      journal.record({ type: 'skipped', step });
      return;
    }
    attempt = signed.attempt;
    // Nothing may broadcast until the signature is durably recorded.
    journal.record({ type: 'pending', step, attempt });
    try { await broadcast(signed.bytes); } catch { /* Reconcile the recorded signature even if submission timed out. */ }
  }
  const result = await confirm(attempt);
  if (result !== 'finalized') {
    throw new SmokeError(step + ' ' + result + ' (' + attempt.signature + '). Preserve the journal and verify the transaction before recovery.');
  }
  journal.record({ type: 'finalized', step });
}
