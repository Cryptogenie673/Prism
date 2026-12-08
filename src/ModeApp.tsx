import { lazy, Suspense, useEffect, useState } from 'react';
import App from './App.tsx';
import PracticeMarket from './PracticeMarket.tsx';
import { PrismBoot } from './PrismLogo.tsx';
import { localConfig } from './funded/model.ts';
import { devnetFundedConfig } from './networkConfig.ts';

const FundedApp = lazy(() => import('./funded/FundedApp.tsx'));
// Funded mode is off unless a configuration is pinned. Devnet (test SOL) is opt-in with VITE_FUNDED_NETWORK=devnet;
// otherwise only the strict local-validator configuration is accepted.
const config = !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) ? null : import.meta.env.VITE_FUNDED_NETWORK === 'devnet'
  ? devnetFundedConfig(import.meta.env)
  : localConfig(
    window.location.hostname,
    import.meta.env.VITE_FUNDED_LOCAL_RPC,
    import.meta.env.VITE_FUNDED_LOCAL_GENESIS,
    import.meta.env.VITE_FUNDED_LOCAL_PROGRAM_SHA256
  );

function storedTheme(): 'dark' | 'light' | null {
  try {
    const value = localStorage.getItem('prism-theme') || localStorage.getItem('fuzzy-theme');
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function systemTheme(): 'dark' | 'light' {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'dark';
  }
}

function initialTheme(): 'dark' | 'light' {
  // index.html already resolved this before paint; fall back for safety.
  const applied = document.documentElement.dataset.theme;
  if (applied === 'light' || applied === 'dark') return applied;
  return storedTheme() ?? systemTheme();
}

function SunIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>;
}

function MoonIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.6 6.6 0 0 0 10.5 10.5z" />
  </svg>;
}

export default function ModeApp() {
  const [mode, setMode] = useState<'demo' | 'funded' | 'practice'>('demo');
  const [practiceStarted, setPracticeStarted] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(initialTheme);
  function showPractice() {
    setPracticeStarted(true);
    setMode('practice');
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  // Follow the device theme until the user makes an explicit choice.
  useEffect(() => {
    if (storedTheme()) return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setTheme(event.matches ? 'dark' : 'light');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  function chooseTheme(next: 'dark' | 'light') {
    setTheme(next);
    try { localStorage.setItem('prism-theme', next); } catch { /* storage may be unavailable */ }
  }
  return <>
    <nav className="funded-switch" aria-label="Market mode">
      <button aria-pressed={mode === 'demo'} onClick={() => setMode('demo')}>Demo mode</button>
      <button aria-pressed={mode === 'practice'} onClick={showPractice}>Practice (simulated)</button>
      <button aria-pressed={mode === 'funded'} onClick={() => setMode('funded')}>Funded mode</button>
      <div className="theme-toggle" role="group" aria-label="Color theme">
        <button aria-label="Light theme" title="Light theme" aria-pressed={theme === 'light'} onClick={() => chooseTheme('light')}>
          <SunIcon />
        </button>
        <button aria-label="Dark theme" title="Dark theme" aria-pressed={theme === 'dark'} onClick={() => chooseTheme('dark')}>
          <MoonIcon />
        </button>
      </div>
    </nav>
    <PrismBoot />
    <div hidden={mode !== 'demo'}><App onPractice={showPractice} pauseFeeds={mode !== 'demo'} /></div>
    {practiceStarted && <div hidden={mode !== 'practice'}><PracticeMarket /></div>}
    {mode === 'funded' && <Suspense fallback={<p role="status">Loading funded mode…</p>}><FundedApp config={config} /></Suspense>}
  </>;
}
