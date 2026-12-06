import { lazy, Suspense, useEffect, useState } from 'react';
import App from './App.tsx';
import PracticeMarket from './PracticeMarket.tsx';
import { localConfig } from './funded/model.ts';
import { devnetFundedConfig } from './networkConfig.ts';

const FundedApp = lazy(() => import('./funded/FundedApp.tsx'));
// Funded mode is off unless a configuration is pinned. Devnet (test SOL) is opt-in with VITE_FUNDED_NETWORK=devnet;
// otherwise only the strict local-validator configuration is accepted.
const config = import.meta.env.VITE_FUNDED_NETWORK === 'devnet'
  ? devnetFundedConfig(import.meta.env)
  : localConfig(
    window.location.hostname,
    import.meta.env.VITE_FUNDED_LOCAL_RPC,
    import.meta.env.VITE_FUNDED_LOCAL_GENESIS,
    import.meta.env.VITE_FUNDED_LOCAL_PROGRAM_SHA256
  );

export default function ModeApp() {
  const [mode, setMode] = useState<'demo' | 'funded' | 'practice'>('demo');
  const [practiceStarted, setPracticeStarted] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try { return localStorage.getItem('fuzzy-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  function showPractice() {
    setPracticeStarted(true);
    setMode('practice');
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  function toggleTheme() {
    setTheme(current => current === 'dark' ? 'light' : 'dark');
  }
  return <>
    <nav className="funded-switch" aria-label="Market mode">
      <button aria-pressed={mode === 'demo'} onClick={() => setMode('demo')}>Demo mode</button>
      <button aria-pressed={mode === 'practice'} onClick={showPractice}>Practice (simulated)</button>
      <button aria-pressed={mode === 'funded'} onClick={() => setMode('funded')}>Funded mode</button>
      <button className="theme-toggle" onClick={toggleTheme} aria-label="Toggle color theme">
        {theme === 'dark' ? 'Light theme' : 'Dark theme'}
      </button>
    </nav>
    <div hidden={mode !== 'demo'}><App onPractice={showPractice} pauseFeeds={mode !== 'demo'} /></div>
    {practiceStarted && <div hidden={mode !== 'practice'}><PracticeMarket /></div>}
    {mode === 'funded' && <Suspense fallback={<p role="status">Loading funded mode…</p>}><FundedApp config={config} /></Suspense>}
  </>;
}
