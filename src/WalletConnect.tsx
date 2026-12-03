import { useEffect, useState } from 'react';
import {
  useWallet,
  useConnection
} from '@solana/wallet-adapter-react';
import {
  WalletMultiButton
} from '@solana/wallet-adapter-react-ui';
import { LAMPORTS_PER_SOL, type PublicKey } from '@solana/web3.js';

function WalletBalance({ publicKey }: { publicKey: PublicKey }) {
  const { connection } = useConnection();
  const [result, setResult] = useState<{
    connection: typeof connection;
    balance: number | null;
  } | null>(null);

  useEffect(() => {
    let active = true;

    async function loadBalance() {
      try {
        const lamports = await connection.getBalance(publicKey);

        if (active) {
          setResult({ connection, balance: lamports / LAMPORTS_PER_SOL });
        }
      } catch {
        if (active) setResult({ connection, balance: null });
      }
    }

    void loadBalance();

    return () => {
      active = false;
    };
  }, [publicKey, connection]);

  const balance = result?.connection === connection ? result.balance : null;
  return balance === null ? 'Unavailable' : `${balance.toFixed(4)} SOL`;
}

export default function WalletConnect() {
  const { publicKey, connected } = useWallet();

  return (
    <div className="wallet-connect">
      <span className="devnet-badge" role="status" title="Test money only — no real value">
        Devnet · test money
      </span>
      {connected && (
        <small style={{
          display: 'block',
          color: '#c5f36b',
          marginBottom: '6px'
        }}>
          Devnet: {
            publicKey
              ? <WalletBalance key={publicKey.toBase58()} publicKey={publicKey} />
              : 'Unavailable'
          }
        </small>
      )}

      <WalletMultiButton />

      <small className="wallet-help">
        Switch your wallet to Devnet in Settings.{' '}
        <a href="https://faucet.solana.com/" target="_blank" rel="noopener noreferrer">
          Get free test SOL
        </a>{' '}
        — test SOL has no real value and is free from the faucet.
      </small>
    </div>
  );
}
