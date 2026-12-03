import { emptyDemoLedger, type DemoLedger } from './demoMarkets.ts';

const NAME = 'fuzzy-demo-v1';
let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('demo');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

export function demoChannel() {
  return new BroadcastChannel(NAME);
}

export async function demoTransaction(update?: (current: DemoLedger) => DemoLedger): Promise<DemoLedger> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('demo', update ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('demo');
    const request = store.get('ledger');
    let result: DemoLedger;
    let failure: unknown;
    request.onsuccess = () => {
      const previous = (request.result as DemoLedger | undefined) ?? emptyDemoLedger();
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
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Demo storage transaction failed.'));
  });
}
