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
    </div>
  );
}
