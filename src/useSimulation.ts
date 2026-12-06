import { useEffect, useState } from 'react';
import { simChannel, simTransaction, type SimLedger } from './simStore.ts';

export function useSimulation() {
  const [ledger, setLedger] = useState<SimLedger | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const channel = simChannel();
    const publish = (next: SimLedger) => {
      if (!controller.signal.aborted) {
        setLedger(current => !current || next.revision > current.revision ? next : current);
        setError('');
      }
    };
    if (channel) channel.onmessage = () => {
      void simTransaction().then(publish).catch(() => {
        if (!controller.signal.aborted) setError('Could not read your saved simulation.');
      });
    };
    void simTransaction().then(publish).catch(() => {
      if (!controller.signal.aborted) setError('Simulation storage is unavailable. This round will not be saved.');
    });
    return () => {
      controller.abort();
      channel?.close();
    };
  }, []);

  async function update(change: (current: SimLedger) => SimLedger) {
    const next = await simTransaction(change);
    setLedger(current => !current || next.revision > current.revision ? next : current);
    simChannel()?.postMessage(null);
  }

  return { ledger, error, update };
}
