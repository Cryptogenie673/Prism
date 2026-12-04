import { lazy, Suspense, useState } from 'react';
import App from './App.tsx';
import { devnetConfig, localConfig } from './funded/model.ts';

const FundedApp = lazy(() => import('./funded/FundedApp.tsx'));
// Funded mode is off unless a configuration is pinned. Devnet (test SOL) is opt-in with VITE_FUNDED_NETWORK=devnet;
// otherwise only the strict local-validator configuration is accepted.
const config = import.meta.env.VITE_FUNDED_NETWORK === 'devnet'
  ? devnetConfig(
    import.meta.env.VITE_FUNDED_DEVNET_RPC,
    import.meta.env.VITE_FUNDED_DEVNET_GENESIS,
    import.meta.env.VITE_FUNDED_DEVNET_PROGRAM_SHA256,
    import.meta.env.VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY
  )
  : localConfig(
    window.location.hostname,
    import.meta.env.VITE_FUNDED_LOCAL_RPC,
    import.meta.env.VITE_FUNDED_LOCAL_GENESIS,
    import.meta.env.VITE_FUNDED_LOCAL_PROGRAM_SHA256
  );

export default function ModeApp() {
  const [funded, setFunded] = useState(false);
  return <>
    <nav className="funded-switch" aria-label="Market mode">
      <button aria-pressed={!funded} onClick={() => setFunded(false)}>Demo mode</button>
      <button aria-pressed={funded} onClick={() => setFunded(true)}>Funded mode</button>
    </nav>
    <div hidden={funded}><App /></div>
    {funded && <Suspense fallback={<p role="status">Loading funded mode…</p>}><FundedApp config={config} /></Suspense>}
  </>;
}
