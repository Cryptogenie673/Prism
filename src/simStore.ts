import { ASSETS, type Asset } from './assets.ts';
import { INITIAL_SIM_BALANCE } from './demoTrade.ts';

// Simulation is deliberately isolated from the demo ledger: its own IndexedDB database,
// its own balance, its own rounds. Nothing here reads or writes fuzzy-demo-v1.
const NAME = 'fuzzy-sim-v1';
let database: Promise<IDBDatabase> | undefined;

export interface SimActive {
  weights: number[];
  shares: number;
  charge: bigint;
  payouts: bigint[];
}

export interface SimRound {
  id: number;
  weights: number[];
  shares: number;
  charge: bigint;
  payouts: bigint[];
  returns: number[];
  winner: Asset;
  settledAt: number;
}

export interface SimLedger {
  revision: number;
  balance: bigint;
  rounds: SimRound[];
  active: SimActive | null;
}

export function emptySimLedger(): SimLedger {
  return { revision: 0, balance: INITIAL_SIM_BALANCE, rounds: [], active: null };
}

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sim');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  database = opening;
  return opening;
}

export function simChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(NAME) : null;
}

export async function simTransaction(update?: (current: SimLedger) => SimLedger): Promise<SimLedger> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('sim', update ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('sim');
    const request = store.get('ledger');
    let result: SimLedger;
    let failure: unknown;
    request.onsuccess = () => {
      const previous = (request.result as SimLedger | undefined) ?? emptySimLedger();
      try {
        const next = update?.(previous) ?? previous;
        if (next === previous) {
          result = previous;
        } else {
          result = { ...next, revision: previous.revision + 1 };
          store.put(result, 'ledger');
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Simulation storage failed.'));
  });
}

// Deterministic simulated returns: round 1 is the documented example, later rounds are
// derived from the round id so a reload never changes a settled result and returns are distinct.
export function simulatedReturns(roundId: number): number[] {
  if (roundId === 1) return [2.1, -0.4, 0.8, -1.2];
  const seed = Math.imul(roundId, 2654435761) >>> 0;
  return ASSETS.map((_, index) => {
    const chunk = (seed >>> (index * 7)) & 0xffff;
    return Math.round((chunk / 0xffff * 8 - 4 + index * 0.37) * 10) / 10;
  });
}

export function simulatedWinner(returns: number[]): Asset {
  let best = 0;
  for (let index = 1; index < returns.length; index++) {
    if (returns[index] > returns[best]) best = index;
  }
  return ASSETS[best];
}

export function placeSimTrade(ledger: SimLedger, active: SimActive): SimLedger {
  if (ledger.active) throw new Error('Settle the current simulation round first.');
  if (active.charge > ledger.balance) throw new Error('The quote exceeds your simulation balance.');
  return { ...ledger, balance: ledger.balance - active.charge, active };
}

export function settleSimRound(ledger: SimLedger, now: number): SimLedger {
  if (!ledger.active) throw new Error('There is no simulation round to settle.');
  const id = (ledger.rounds[0]?.id ?? 0) + 1;
  const returns = simulatedReturns(id);
  const winner = simulatedWinner(returns);
  const payout = ledger.active.payouts[ASSETS.indexOf(winner)];
  const round: SimRound = { id, ...ledger.active, returns, winner, settledAt: now };
  return { ...ledger, balance: ledger.balance + payout, rounds: [round, ...ledger.rounds], active: null };
}
