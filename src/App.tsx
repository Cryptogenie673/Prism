import { lazy, Suspense, useState } from 'react';
import { probabilities, weightedValue } from './lmsr';
import { demoPayout, formatCredits, INITIAL_DEMO_BALANCE, parseCredits, quoteDemoBudget } from './demoTrade';
import { maximumLoss } from './tradeAmounts';
import WalletConnect from './WalletConnect';
import { ASSETS, ASSET_DETAILS } from './assets';
import './App.css';

const Analysis = lazy(() => import('./Analysis'));
const outcomes = ASSETS;
const colors = ASSETS.map(asset => ASSET_DETAILS[asset].color);
const names = ASSETS.map(asset => ASSET_DETAILS[asset].name);

type Position = {
  id: number;
  prediction: string;
  shares: number;
  cost: bigint;
  weights: number[];
};

function initialLedger() {
  return {
    q: [0, 0, 0, 0],
    balance: INITIAL_DEMO_BALANCE,
    positions: [] as Position[],
    winner: null as number | null,
    history: [[0.25, 0.25, 0.25, 0.25]]
  };
}

function App() {
  const [ledger, setLedger] = useState(initialLedger);
  const { q, balance, positions, winner, history } = ledger;
  const [weights, setWeights] = useState([0, 0, 0, 0]);
  const [mode, setMode] = useState<'standard' | 'custom'>('standard');
  const [amount, setAmount] = useState('10');
  const [page, setPage] = useState<'markets' | 'portfolio' | 'analysis'>('markets');

  const resolved = winner !== null;
  const prices = probabilities(q);
  const value = weightedValue(q, weights);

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
  const trade = resolved ? null : quoteDemoBudget(q, weights, budget);
  const insufficient = trade !== null && trade.charge > balance;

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

  const canTrade = !resolved && trade !== null && !insufficient;
  const totalSpent = positions.reduce((total, position) => total + position.cost, 0n);

  function changeMode(next: 'standard' | 'custom') {
    if (resolved) return;
    setMode(next);
    setWeights([0, 0, 0, 0]);
  }

  function toggleOutcome(index: number) {
    if (resolved) return;

    setWeights(previous =>
      previous.map((weight, i) =>
        i === index ? (weight === 1 ? 0 : 1) : weight
      )
    );
  }

  function updateWeight(index: number, amount: number) {
    if (resolved) return;

    setWeights(previous =>
      previous.map((weight, i) =>
        i === index ? amount / 100 : weight
      )
    );
  }

  function executeTrade() {
    if (!canTrade || !trade) return;

    const position: Position = {
      id: positions.length + 1,
      prediction,
      shares: trade.shares,
      cost: trade.charge,
      weights: [...weights]
    };

    setLedger(current => current === ledger ? {
      ...current,
      positions: [position, ...current.positions],
      balance: current.balance - trade.charge,
      q: trade.newQ,
      history: [...current.history, trade.probabilities]
    } : current);
  }

  function resolveMarket(index: number) {
    if (resolved || !window.confirm(`Confirm ${outcomes[index]} as the winner?`)) return;

    setLedger(current => current.winner !== null ? current : {
      ...current,
      winner: index,
      balance: current.balance + current.positions.reduce(
        (total, position) => total + demoPayout(position.weights, position.shares, index),
        0n
      )
    });
  }

  function resetMarket() {
    setWeights([0, 0, 0, 0]);
    setMode('standard');
    setAmount('10');
    setLedger(initialLedger());
  }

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
          fuzzy<span>.</span>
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
          <strong>{formatCredits(balance)} credits</strong>
        </div>

        <WalletConnect />

      </header>

      <main className="dashboard">

        {page === 'markets' && (
          <>
            <div className="market-header">

              <div className="market-category">
                Crypto / Monthly performance
              </div>

              <h1>
                Which cryptocurrency will perform best this month?
              </h1>

              <span className="market-status">
                {resolved ? 'Resolved' : 'Open market'}
              </span>

              {winner !== null && (
                <p>Winner: {outcomes[winner]}</p>
              )}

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
                    disabled={resolved}
                    onClick={() => changeMode('standard')}
                  >
                    Standard
                  </button>

                  <button
                    className={mode === 'custom' ? 'active-mode' : ''}
                    disabled={resolved}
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

                {outcomes.map((outcome, i) => (
                  <div
                    className={`selection-row ${weights[i] > 0 ? 'selected-row' : ''}`}
                    key={outcome}
                  >

                    {mode === 'standard' ? (

                      <button
                        className="selection-button"
                        disabled={resolved}
                        onClick={() => toggleOutcome(i)}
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
                          disabled={resolved}
                          value={Math.round(weights[i] * 100)}
                          onChange={e =>
                            updateWeight(i, Number(e.target.value))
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
                      : 'Model-implied payout per share'}
                  </small>

                </div>

                <div className="amount-field">
                  <label htmlFor="spending-amount">Spend (credits)</label>
                  <input
                    id="spending-amount"
                    inputMode="decimal"
                    value={amount}
                    disabled={resolved}
                    aria-invalid={Boolean(amountError)}
                    onChange={event => setAmount(event.target.value)}
                  />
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
                    <div className="summary-row">
                      <span>Maximum possible loss</span>
                      <strong>{formatCredits(maximumLoss(trade.charge, trade.payouts))} credits</strong>
                    </div>
                    <table className="demo-quote-table">
                      <caption>If this trade executes</caption>
                      <thead><tr><th>Winner</th><th>Implied odds</th><th>Payout</th><th>Net P&amp;L</th></tr></thead>
                      <tbody>{outcomes.map((outcome, i) => (
                        <tr key={outcome}>
                          <th scope="row">{outcome}</th>
                          <td>{(trade.probabilities[i] * 100).toFixed(2)}%</td>
                          <td>{formatCredits(trade.payouts[i])}</td>
                          <td>{formatCredits(trade.payouts[i] - trade.charge)}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
                {insufficient && <p role="alert">Insufficient demo credits for this quote.</p>}
                <button className="primary-button" disabled={!canTrade} onClick={executeTrade}>
                  {resolved ? 'Market closed' : 'Buy prediction'}
                </button>

                <small className="demo-label">
                  Virtual credits only
                </small>

              </aside>

            </div>
          </>
        )}

        {page === 'portfolio' && (

          <section className="portfolio-page">

            <h1>Portfolio</h1>

            <div className="portfolio-stats">

              <div>
                <small>Available balance</small>
                <h2>{formatCredits(balance)}</h2>
              </div>

              <div>
                <small>Total spent</small>
                <h2>{formatCredits(totalSpent)}</h2>
              </div>

              <div>
                <small>Positions</small>
                <h2>{positions.length}</h2>
              </div>

            </div>

            {positions.length === 0 && (

              <div className="empty-state">

                <h3>No positions yet</h3>

                <p>
                  Your purchased predictions will appear here.
                </p>

                <button onClick={() => setPage('markets')}>
                  Explore markets
                </button>

              </div>

            )}

            {positions.map(position => {

              const payout = winner !== null
                ? demoPayout(position.weights, position.shares, winner)
                : 0n;

              const profit = payout - position.cost;

              return (

                <div className="position-card" key={position.id}>

                  <div className="section-heading">

                    <h3>{position.prediction}</h3>

                    <span className="market-status">
                      {resolved ? 'Settled' : 'Open'}
                    </span>

                  </div>

                  <div className="summary-row">

                    <span>Shares</span>
                    <strong>{position.shares}</strong>

                  </div>

                  <div className="summary-row">

                    <span>Amount spent</span>

                    <strong>
                      {formatCredits(position.cost)} credits
                    </strong>

                  </div>

                  {!resolved ? (
                    <>

                      <h3>Possible payouts</h3>

                      {outcomes.map((outcome, i) => (
                        <div className="summary-row" key={outcome}>

                          <span>{outcome}</span>

                          <strong>
                            {formatCredits(demoPayout(position.weights, position.shares, i))} credits
                          </strong>

                        </div>
                      ))}

                    </>
                  ) : (
                    <>

                      <div className="summary-row">

                        <span>Final payout</span>

                        <strong>
                          {formatCredits(payout)} credits
                        </strong>

                      </div>

                      <div className="summary-row">

                        <span>Net P&L</span>

                        <strong style={{
                          color: profit >= 0n
                            ? '#c5f36b'
                            : '#ef4444'
                        }}>
                          {profit >= 0n ? '+' : ''}
                          {formatCredits(profit)} credits
                        </strong>

                      </div>

                    </>
                  )}

                </div>

              );
            })}

          </section>

        )}

        {page === 'analysis' && (
          <Suspense fallback={<p role="status">Loading Analysis…</p>}>
            <Analysis q={q} />
          </Suspense>
        )}

        <details className="demo-controls">

          <summary>Demo controls</summary>

          <h3>Resolve market</h3>

          {outcomes.map((outcome, i) => (
            <button
              key={outcome}
              disabled={resolved}
              onClick={() => resolveMarket(i)}
            >
              {outcome} wins
            </button>
          ))}

          <button onClick={resetMarket}>
            Reset market
          </button>

        </details>

        <footer className="footer">
          Fuzzy Markets · Dev prototype
        </footer>

      </main>

    </div>
  );
}

export default App;
