
import {
  Connection,
  clusterApiUrl,
  PublicKey,
  LAMPORTS_PER_SOL
} from '@solana/web3.js';

export const connection = new Connection(
  clusterApiUrl('devnet'),
  'confirmed'
);

type PhantomProvider = {
  isPhantom?: boolean;
  publicKey?: PublicKey;
  connect: () => Promise<{ publicKey: PublicKey }>;
  disconnect: () => Promise<void>;
};

export function getProvider(): PhantomProvider | null {
  const phantom = (
    window as Window & {
      phantom?: {
        solana?: PhantomProvider;
      };
    }
  ).phantom?.solana;

  if (phantom?.isPhantom) {
    return phantom;
  }

  return null;
}

export async function connectWallet(): Promise<string> {
  const provider = getProvider();

  if (!provider) {
    throw new Error('Phantom wallet not found');
  }

  const response = await provider.connect();

  return response.publicKey.toString();
}

export async function disconnectWallet(): Promise<void> {
  const provider = getProvider();

  if (provider) {
    await provider.disconnect();
  }
}

export async function getWalletBalance(
  address: string
): Promise<number> {
  const publicKey = new PublicKey(address);

  const balance = await connection.getBalance(publicKey);

  return balance / LAMPORTS_PER_SOL;
}

export function shortenAddress(address: string): string {
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}
