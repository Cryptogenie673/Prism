import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { probabilities, weightedValue } from './lmsr';
import { formatCredits, parseCredits, quoteDemoBudget } from './demoTrade';
import { countdown, isTradable, marketFor, timeframeIds, TIMEFRAMES, venueRuleLabels, type Timeframe } from './demoMarkets';
import { PriceFeedStatus } from './PriceFeedStatus.tsx';
import { useDemoMarkets } from './useDemoMarkets';
import DemoPortfolio from './DemoPortfolio';
import PredictionRiskPanel from './PredictionRiskPanel.tsx';
import { estimateDemoWinner } from './demoRiskModel.ts';
import WalletConnect from './WalletConnect';
import { PrismLogo } from './PrismLogo.tsx';
import { ASSETS, ASSET_DETAILS } from './assets';
import './App.css';

const Analysis = lazy(() => import('./Analysis'));
const outcomes = ASSETS;
const colors = ASSETS.map(asset => ASSET_DETAILS[asset].color);
const names = ASSETS.map(asset => ASSET_DETAILS[asset].name);

const priceLabel = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const FIRST_VISIT_KEY = 'fuzzy-first-visit-dismissed';

function firstVisit() {
  try { return localStorage.getItem(FIRST_VISIT_KEY) !== '1'; } catch { return true; }
}

function App({ onPractice, pauseFeeds }: { onPractice: () => void; pauseFeeds: boolean }) {
  const [timeframe, setTimeframe] = useState<Timeframe>('5m');
  const [weights, setWeights] = useState([0, 0, 0, 0]);
  const [mode, setMode] = useState<'standard' | 'custom'>('standard');
  const [amount, setAmount] = useState('10');
  const [page, setPage] = useState<'markets' | 'portfolio' | 'analysis'>('markets');
  const [tradeError, setTradeError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [firstVisitOpen, setFirstVisitOpen] = useState(firstVisit);
  const inFlight = useRef(false);

  const { ledger, now, storageError, feedErrors, live, lastLive, liveUnavailable, globalLive, usLive, krakenLive, buy } =
    useDemoMarkets(page, timeframe, !pauseFeeds);
  const next = marketFor(timeframe, now);
  const market = ledger?.markets[next.id] ?? next;
  const { q, history } = market;
  const tradingOpen = Boolean(ledger && !storageError && isTradable(market, now));
  const prices = probabilities(q);
  const value = weightedValue(q, weights);
  const past = Object.values(ledger?.markets ?? {}).filter(entry =>
    entry.timeframe === timeframe && entry.endsAt <= now)
    .sort((a, b) => b.endsAt - a.endsAt).slice(0, 3);
  const comparable = market.open && live && live.quote === market.open.quote && `${live.source} spot` === market.open.venue;
  const openingIssue = !market.open ? feedErrors[market.id] : undefined;

  let budget = 0n;
  let amountError = '';
  if (amount.trim()) {
    try {
      budget = parseCredits(amount);
      if (budget === 0n) amountError = 'Enter an amount greater than zero.';
    } catch (error) {
      amountError = error instanceof Error ? error.message : 'Enter a valid spending amount.';
    }
  }
  const trade = useMemo(() => quoteDemoBudget(q, weights, budget), [q, weights, budget]);
  const canEstimate = page === 'markets' && tradingOpen && Boolean(trade);
  const modelOdds = useMemo(() => canEstimate ? estimateDemoWinner(market.open, market.endsAt, live) : null,
    [canEstimate, market.open, market.endsAt, live]);
  const insufficient = trade !== null && ledger !== null && trade.charge > ledger.balance;

  const prediction = weights
    .map((weight, index) =>
      weight > 0
        ? mode === 'standard'
          ? outcomes[index]
          : `${outcomes[index]} (${Math.round(weight * 100)}%)`
        : null
    )
    .filter(Boolean)
    .join(' or ');

  const canTrade = tradingOpen && !placing && trade !== null && !insufficient;

  function changeMode(nextMode: 'standard' | 'custom') {
    setMode(nextMode);
    setWeights([0, 0, 0, 0]);
    setTradeError('');
  }

  function updateWeight(index: number, weight: number) {
    setWeights(previous => previous.map((value, i) => i === index ? weight : value));
    setTradeError('');
  }

  async function executeTrade() {
    if (!canTrade || inFlight.current) return;
    inFlight.current = true;
    setPlacing(true);
    setTradeError('');
    setFeedback('');
    const before = probabilities(q);
    try {
      await buy(market.id, history.length - 1, budget, weights, prediction);
      const after = trade?.probabilities ?? before;
      const moved = outcomes.map((asset, index) => ({ asset, delta: after[index] - before[index] }))
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
      if (moved && Math.abs(moved.delta) > 0.00005) {
        setFeedback(`Prediction saved · ${moved.asset} implied odds ${(before[outcomes.indexOf(moved.asset)] * 100).toFixed(1)}% → ${(after[outcomes.indexOf(moved.asset)] * 100).toFixed(1)}%`);
      } else {
        setFeedback('Prediction saved · the book barely moved.');
      }
    } catch (error) {
      setTradeError(error instanceof Error ? error.message : 'The prediction could not be saved.');
    } finally {
      inFlight.current = false;
      setPlacing(false);
    }
  }

  // Quick keyboard controls: 1-4 toggle outcomes, Enter trades, Escape clears. Inputs are exempt.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (page !== 'markets' || placing) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.key >= '1' && event.key <= '4') {
        const index = Number(event.key) - 1;
        updateWeight(index, mode === 'standard' ? (weights[index] === 1 ? 0 : 1) : (weights[index] === 1 ? 0 : 1));
        event.preventDefault();
      } else if (event.key === 'Escape') {
        setWeights([0, 0, 0, 0]);
        setTradeError('');
        setFeedback('');
      } else if (event.key === 'Enter' && canTrade) {
        void executeTrade();
        event.preventDefault();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function chartPoints(index: number) {
    if (history.length === 1) {
      const y = 220 - history[0][index] * 200;
      return `0,${y} 600,${y}`;
    }

    return history.map((entry, i) => {
      const x = (i / (history.length - 1)) * 600;
      const y = 220 - entry[index] * 200;

      return `${x},${y}`;
    }).join(' ');
  }

  return (
    <div className="app-shell">

      <header className="navbar">

        <div className="brand">
          <PrismLogo />
        </div>

        <nav className="nav-links">
          <button
            className={page === 'markets' ? 'nav-active' : ''}
            onClick={() => setPage('markets')}
          >
            Markets
          </button>

          <button
            className={page === 'portfolio' ? 'nav-active' : ''}
            onClick={() => setPage('portfolio')}
          >
            Portfolio
          </button>

          <button
            className={page === 'analysis' ? 'nav-active' : ''}
            onClick={() => setPage('analysis')}
          >
            Analysis
          </button>
        </nav>

        <div className="wallet-display">
          <small>Demo balance</small>
          <strong>{ledger ? `${formatCredits(ledger.balance)} credits` : '—'}</strong>
        </div>

        <WalletConnect />

      </header>

      <main className="dashboard">

        {page === 'markets' && (
          <>
            <div className="market-header">
              <h1>Which cryptocurrency will perform best?</h1>
              <nav className="market-timeframes" aria-label="Market timeframe">
                {timeframeIds.map(id => {
                  const scheduled = marketFor(id, now);
                  return <button key={id} aria-pressed={id === timeframe} type="button"
                    onClick={() => { setTimeframe(id); setTradeError(''); }}>
                    {TIMEFRAMES[id].label} <span aria-hidden="true">{countdown(scheduled.endsAt, now)}</span>
                  </button>;
                })}
              </nav>
              <p className="market-clock">
                <span className="market-status">{tradingOpen ? 'Open market' : openingIssue ? 'Opening prices unavailable' : 'Waiting for opening prices'}</span>
                <span>Closes in <strong data-testid="market-countdown">{countdown(market.endsAt, now)}</strong></span>
                <time dateTime={new Date(market.endsAt).toISOString()}>
                  {new Date(market.endsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC
                </time>
              </p>
              {firstVisitOpen && <section className="guided-tour first-visit-tour" aria-label="Guided first prediction">
                <div className="section-heading">
                  <h2>New here? Predict in 60 seconds</h2>
                  <button type="button" onClick={() => {
                    setFirstVisitOpen(false);
                    try { localStorage.setItem(FIRST_VISIT_KEY, '1'); } catch { /* storage may be blocked */ }
                  }}>Dismiss tour</button>
                </div>
                <ol>
                  <li><strong>Choose outcomes.</strong> Standard picks one or more; Custom sets independent weights.</li>
                  <li><strong>Read the payout matrix.</strong> Green is profit, red is loss, for each possible winner.</li>
                  <li><strong>No prices right now?</strong> The separate Simulation mode always settles so you can try the full flow.</li>
                </ol>
                <button type="button" className="tour-start" onClick={onPractice}>Start guided practice</button>
              </section>}
              {openingIssue && <div className="feed-recovery">
                <p>Trading will open after all four opening prices are verified. Retrying automatically.</p>
                <button type="button" onClick={onPractice}>Try simulated practice</button>
                <details><summary>Why is trading paused?</summary><p>{openingIssue}</p></details>
              </div>}
              {storageError && <p role="alert">{storageError}</p>}

              <div className="decision-strip" aria-label="Odds at a glance">
                {outcomes.map((outcome, i) => (
                  <div className="decision-card" key={outcome}>
                    <span className="decision-card-asset">{outcome}</span>
                    <strong className="decision-card-odds">{(prices[i] * 100).toFixed(1)}%</strong>
                    <span className="decision-card-sub">{names[i]}</span>
                    <div className="probability-track">
                      <div style={{ width: `${prices[i] * 100}%`, background: colors[i] }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="trading-layout">

              <section className="market-content">

                <div className="chart-card">

                  <div className="section-heading">
                    <h3>LMSR implied prices</h3>

                    <small>
                      {history.length - 1}{' '}
                      {history.length === 2 ? 'trade' : 'trades'}
                    </small>
                  </div>

                  <div className="chart-legend">
                    {outcomes.map((outcome, i) => (
                      <span key={outcome}>
                        <i style={{ background: colors[i] }} />
                        {outcome}
                      </span>
                    ))}
                  </div>

                  <svg
                    viewBox="0 0 600 240"
                    className="probability-chart"
                  >

                    {[0, 25, 50, 75, 100].map(level => (
                      <line
                        key={level}
                        x1="0"
                        x2="600"
                        y1={220 - level * 2}
                        y2={220 - level * 2}
                        stroke="#2a3038"
                        strokeWidth="1"
                      />
                    ))}

                    {outcomes.map((outcome, i) => (
                      <polyline
                        key={outcome}
                        points={chartPoints(i)}
                        fill="none"
                        stroke={colors[i]}
                        strokeWidth="2.5"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ))}

                  </svg>

                  <div className="chart-footer">
                    <span>Market opened</span>
                    <span>Latest trade</span>
                  </div>

                </div>

                <section className="outcomes-card">
                  <h3>Cryptocurrency performance</h3>
                  <PriceFeedStatus live={live} lastLive={lastLive} unavailable={liveUnavailable} />
                  <table className="market-price-table">
                    <thead><tr><th>Asset</th><th>Open{market.open ? ` (${market.open.quote})` : ''}</th><th>Current{live ? ` (${live.quote})` : ''}</th><th>Return</th></tr></thead>
                    <tbody>{ASSETS.map(asset => {
                      const open = market.open ? Number(market.open.prices[asset]) / 1e8 : null;
                      const current = live?.prices[asset];
                      const observation = live?.observedAt[asset] ?? 0;
                      const change = comparable && open && current && observation >= market.startsAt
                        ? (current / open - 1) * 100 : null;
                      return <tr key={asset}>
                        <th scope="row">{asset}</th>
                        <td title={market.open ? new Date(market.open.observedAt?.[asset] ?? market.open.boundary - 1).toISOString() : undefined}>
                          {open !== null ? priceLabel.format(open) : '—'}
                        </td>
                        <td title={live ? new Date(live.observedAt[asset]).toISOString() : undefined}>
                          {current !== undefined ? priceLabel.format(current) : '—'}
                        </td>
                        <td>{change !== null ? `${change > 0 ? '+' : ''}${change.toFixed(2)}%` : '—'}</td>
                      </tr>;
                    })}</tbody>
                  </table>
                  <p className="muted-note">{market.open ? `Settlement: ${market.open.venue} · ${market.open.quote}. ${venueRuleLabels[market.open.venue]}`
                    : 'Settlement locks the exchange and observation rule when the market opens.'}</p>
                  {market.open && live && !comparable && <p className="muted-note">
                    Return is unavailable while live prices come from a different source or quote currency.
                  </p>}
                </section>

                <div className="outcomes-card">

                  <h3>Outcomes</h3>

                  {outcomes.map((outcome, i) => (
                    <div className="asset-row" key={outcome}>

                      <div
                        className="asset-icon"
                        style={{ color: colors[i] }}
                      >
                        {outcome[0]}
                      </div>

                      <div className="asset-name">
                        <strong>{names[i]}</strong>
                        <small>{outcome}</small>
                      </div>

                      <div className="asset-probability">

                        <strong>
                          {(prices[i] * 100).toFixed(2)}%
                        </strong>

                        <div className="probability-track">
                          <div
                            style={{
                              width: `${prices[i] * 100}%`,
                              background: colors[i]
                            }}
                          />
                        </div>

                      </div>

                    </div>
                  ))}

                </div>

              </section>

              <aside className="trade-panel">

                <h2>Build prediction</h2>

                <div className="mode-switch">

                  <button
                    className={mode === 'standard' ? 'active-mode' : ''}
                    disabled={placing}
                    onClick={() => changeMode('standard')}
                  >
                    Standard
                  </button>

                  <button
                    className={mode === 'custom' ? 'active-mode' : ''}
                    disabled={placing}
                    onClick={() => changeMode('custom')}
                  >
                    Custom
                  </button>

                </div>

                <p>
                  {mode === 'standard'
                    ? 'Select one or more outcomes.'
                    : 'Customize your payout for each outcome.'}
                </p>

                <div className="quick-presets" aria-label="Quick presets">
                  <button type="button" disabled={placing} onClick={() => { setMode('standard'); setWeights([1, 0, 0, 0]); setTradeError(''); }}>Just SOL</button>
                  <button type="button" disabled={placing} onClick={() => { setMode('standard'); setWeights([1, 1, 1, 1]); setTradeError(''); }}>Spread evenly</button>
                  <button type="button" disabled={placing} onClick={() => { setWeights([0, 0, 0, 0]); setTradeError(''); }}>Clear picks</button>
                </div>

                <div className="exposure-strip" aria-label="Exposure by outcome">
                  {outcomes.map((outcome, i) => weights[i] > 0
                    ? <span key={outcome} title={`${outcome} ${Math.round(weights[i] * 100)}%`}
                        style={{ flexGrow: weights[i], background: colors[i] }}>{outcome}</span>
                    : null)}
                </div>

                {outcomes.map((outcome, i) => (
                  <div
                    className={`selection-row ${weights[i] > 0 ? 'selected-row' : ''}`}
                    key={outcome}
                  >

                    {mode === 'standard' ? (

                      <button
                        className="selection-button"
                        disabled={placing}
                        onClick={() => updateWeight(i, weights[i] === 1 ? 0 : 1)}
                      >

                        <span>
                          {weights[i] === 1 ? '✓ ' : ''}
                          {outcome}
                        </span>

                        <span>
                          {(prices[i] * 100).toFixed(2)}%
                        </span>

                      </button>

                    ) : (
                      <>

                        <div className="weight-label">
                          <strong>{outcome}</strong>

                          <span>
                            {Math.round(weights[i] * 100)}%
                          </span>
                        </div>

                        <input
                          type="range"
                          aria-label={`${outcome} confidence`}
                          min="0"
                          max="100"
                          step="5"
                          disabled={placing}
                          value={Math.round(weights[i] * 100)}
                          onChange={e =>
                            updateWeight(i, Number(e.target.value) / 100)
                          }
                        />

                      </>
                    )}

                  </div>
                ))}

                <div className="prediction-summary">

                  <small>Your prediction</small>

                  <p>{prediction || 'Select outcomes'}</p>

                  <strong className="prediction-value">
                    {mode === 'standard'
                      ? `${(value * 100).toFixed(2)}%`
                      : `${value.toFixed(4)} credits`}
                  </strong>

                  <small>
                    {mode === 'standard'
                      ? 'Combined LMSR implied price'
                      : 'LMSR implied value per share'}
                  </small>

                </div>

                <div className="amount-field">
                  <label htmlFor="spending-amount">Spend (credits)</label>
                  <input
                    id="spending-amount"
                    inputMode="decimal"
                    value={amount}
                    disabled={placing}
                    aria-invalid={Boolean(amountError)}
                    onChange={event => { setAmount(event.target.value); setTradeError(''); }}
                  />
                </div>

                <div className="amount-quick">
                  {[['10', '10'], ['25', '25'], ['50', '50'], ['100', '100']].map(([label, value]) =>
                    <button key={value} type="button" disabled={placing} onClick={() => setAmount(value)}>{label}</button>)}
                </div>
                {amountError && <p role="alert">{amountError}</p>}
                {trade && (
                  <div className="payout-preview">
                    <div className="summary-row total-cost">
                      <span>Actual charge</span><strong>{formatCredits(trade.charge)} credits</strong>
                    </div>
                    <div className="summary-row">
                      <span>Shares</span><strong>{trade.shares.toFixed(4)}</strong>
                    </div>
                    {trade.remainder > 0n && <div className="summary-row">
                      <span>Unspent (share precision or limit)</span>
                      <strong>{formatCredits(trade.remainder)} credits</strong>
                    </div>}
                    <PredictionRiskPanel charge={trade.charge} payouts={trade.payouts} marketOdds={prices}
                      modelOdds={modelOdds} quotedOdds={trade.probabilities} />
                  </div>
                )}
                {insufficient && <p role="alert">Insufficient demo credits for this quote.</p>}
                {tradeError && <p role="alert">{tradeError}</p>}
                {feedback && <p className="trade-feedback" role="status">{feedback}</p>}
                <button className="primary-button" disabled={!canTrade} onClick={() => void executeTrade()}>
                  {placing ? 'Saving prediction…' : 'Buy prediction'}
                </button>

                <small className="demo-label">
                  Virtual credits only · keys 1–4 select outcomes, Enter trades, Esc clears
                </small>
                <details className="how-it-works" open={helpOpen} onToggle={event => setHelpOpen(event.currentTarget.open)}>
                  <summary>How Prism predictions work</summary>
                  <p>Each outcome has its own LMSR book. A standard pick pays the full share payout if that outcome wins. In Custom, a 60% weight pays 60% of the full payout if that asset wins — weights are independent, so you can back several outcomes.</p>
                  <p>Trades move the implied odds. Settlement uses the exchange and observation rule locked when the market opened. Ties or missing evidence refund your charge. Full stakes are virtual credits.</p>
                </details>

              </aside>

            </div>
          </>
        )}

        {page === 'portfolio' && (ledger
          ? <DemoPortfolio ledger={ledger} now={now} globalLive={globalLive} usLive={usLive} krakenLive={krakenLive}
              onMarkets={() => setPage('markets')} />
          : <p role="status">{storageError || 'Loading your portfolio…'}</p>)}

        {page === 'analysis' && (
          <Suspense fallback={<p role="status">Loading Analysis…</p>}>
            <Analysis q={q} market={market} now={now} enabled={!pauseFeeds} />
          </Suspense>
        )}

        {page === 'markets' && past.length > 0 && <section className="outcomes-card market-results">
          <h3>Recent {TIMEFRAMES[timeframe].label.toLowerCase()} markets</h3>
          <ul>{past.map(entry => <li key={entry.id}>
            <time dateTime={new Date(entry.endsAt).toISOString()}>
              {new Date(entry.endsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC
            </time>
            {' · '}
            {!entry.resolution ? 'Awaiting settlement' : entry.resolution.kind === 'winner'
              ? `Winner: ${entry.resolution.winner}`
              : entry.resolution.reason === 'tie' ? 'Voided · tie' : 'Voided · settlement prices unavailable'}
          </li>)}</ul>
        </section>}

        <footer className="footer">
          Prism · one market, many angles · Virtual-credit demo
        </footer>

      </main>

    </div>
  );
}

export default App;
