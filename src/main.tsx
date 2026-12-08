import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import {
  ConnectionProvider,
  WalletProvider
} from '@solana/wallet-adapter-react';

import {
  WalletModalProvider
} from '@solana/wallet-adapter-react-ui';

import { devnetRpc } from './networkConfig.ts';

import '@solana/wallet-adapter-react-ui/styles.css';
import './index.css';
import ModeApp from './ModeApp.tsx';
import './funded/funded.css';
import './ux.css';
import './video-design.css';
import './prism.css';

// Devnet only. Set VITE_DEVNET_RPC to a dedicated free-tier endpoint
// (e.g. Helius/QuickNode) so demo traffic does not rely on the rate-limited
// public Devnet RPC. Never point this at mainnet or testnet.
const endpoint = devnetRpc(import.meta.env);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>
          <ModeApp />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  </StrictMode>
);