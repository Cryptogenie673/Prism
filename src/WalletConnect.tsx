import { useEffect, useState } from 'react';
import {
  useWallet,
  useConnection
} from '@solana/wallet-adapter-react';
import {
  WalletMultiButton
} from '@solana/wallet-adapter-react-ui';
import { LAMPORTS_PER_SOL } from '@solana/web3.js';

export default function WalletConnect() {
  const { publicKey, connected } = useWallet();
  const { connection } = useConnection();

  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    let active = true;

    setBalance(null);

    if (!publicKey || !connected) return;

    async function loadBalance() {
      try {
        if (!publicKey) return;

        const lamports = await connection.getBalance(publicKey);

        if (active) {
          setBalance(lamports / LAMPORTS_PER_SOL);
        }
      } catch {
        if (active) setBalance(null);
      }
    }

    void loadBalance();

    return () => {
      active = false;
    };
  }, [publicKey, connected, connection]);

  return (
    <div className="wallet-connect">
      {connected && (
        <small style={{
          display: 'block',
          color: '#c5f36b',
          marginBottom: '6px'
        }}>
          Devnet: {
            balance === null
              ? 'Unavailable'
              : `${balance.toFixed(4)} SOL`
          }
        </small>
      )}

      <WalletMultiButton />
    </div>
  );
}