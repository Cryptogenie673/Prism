import { useMemo, useState } from 'react';
import { ASSETS, ASSET_DETAILS } from './assets.ts';
import { formatCredits, parseCredits, quoteDemoBudget } from './demoTrade.ts';
import { maximumLoss } from './tradeAmounts.ts';
import { emptySimLedger, placeSimTrade, settleSimRound, type SimActive } from './simStore.ts';
import { useSimulation } from './useSimulation.ts';

const MARKET_Q = ASSETS.map(() => 0);
const EXAMPLE_WEIGHTS = [0.6, 0, 1, 0];
const TOUR_KEY = 'fuzzy-guided-tour-dismissed';

function tourDismissed() {
  try { return localStorage.getItem(TOUR_KEY) === '1'; } catch { return false; }
}

export default function PracticeMarket() {
  const { ledger, error, update } = useSimulation();
  const [weights, setWeights] = useState(EXAMPLE_WEIGHTS);
  const [amount, setAmount] = useState('10');
  const [tourOpen, setTourOpen] = useState(!tourDismissed());
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const view = ledger ?? emptySimLedger();

  let budget = 0n;
  let inputError = '';
  try {
    if (amount.trim()) budget = parseCredits(amount);
  } catch (problem) {
    inputError = problem instanceof Error ? problem.message : 'Enter a valid amount.';
  }
  const quote = !view.active && !inputError ? quoteDemoBudget(MARKET_Q, weights, budget) : null;
  const round = view.active;
  const settled = view.rounds[0];
  const stage = view.active ? 'review' : 'build';
  const balance = view.balance;
  const history = useMemo(() => view.rounds.slice(0, 5), [view.rounds]);

  function dismissTour() {
    setTourOpen(false);
    try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* storage may be blocked */ }
  }

  function resetWeights() {
    setWeights(EXAMPLE_WEIGHTS);
    setAmount('10');
  }

  async function enterPrediction() {
    if (!quote || quote.charge > view.balance || busy) return;
    setBusy(true);
    setActionError('');
    // Store the exact displayed quote so the payout shown before settling is the one credited.
    const active: SimActive = {
      weights: [...weights], shares: quote.shares, charge: quote.charge, payouts: [...quote.payouts],
    };
    try {
      await update(current => placeSimTrade(current, active));
    } catch (problem) {
      setActionError(problem instanceof Error ? problem.message : 'The prediction could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function settle() {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await update(current => settleSimRound(current, Date.now()));
    } catch (problem) {
      setActionError(problem instanceof Error ? problem.message : 'The round could not be settled.');
    } finally {
      setBusy(false);
    }
  }

  const winner = settled?.winner;
  const winnerIndex = winner ? ASSETS.indexOf(winner) : -1;
  const settledPayout = settled && winnerIndex >= 0 ? settled.payouts[winnerIndex] : null;

  return <main className="app-shell">
    <div className="dashboard practice-page">
      <div className="market-header practice-heading">
        <span className="market-status simulation-badge">Simulation · separate balance</span>
        <h1>Try a Prism prediction</h1>
        <p>Use simulation credits to back more than one outcome. Your weights set how much you receive if each asset wins.</p>
        <p className="practice-disclosure">Prices and returns are simulated. This sandbox has its own persistent balance and Portfolio; it never touches your demo credits or wallet.</p>
      </div>

      {tourOpen && <section className="guided-tour" aria-label="Guided first prediction">
        <div className="section-heading">
          <h2>60-second guided tour</h2>
          <button type="button" onClick={dismissTour}>Dismiss tour</button>
        </div>
        <ol>
          <li><strong>Pick outcomes.</strong> In Custom mode, each weight pays that fraction of the full payout if the asset wins.</li>
          <li><strong>Check the payout matrix.</strong> Green means profit, red means loss, for each possible winner.</li>
          <li><strong>Place, then settle.</strong> The simulated round always settles so you can see the full lifecycle.</li>
        </ol>
        <button type="button" className="tour-start" onClick={() => {
          resetWeights();
          document.getElementById('practice-spend')?.focus();
        }}>Try the example trade</button>
      </section>}

      <div className="practice-layout">
        <section className="outcomes-card practice-card" aria-labelledby="practice-step">
          {stage === 'build' ? <>
            <h2 id="practice-step">Build your prediction</h2>
            <p className="muted-note">The weights are independent. A 60% weight pays 60% of the full payout if that asset wins.</p>
            {ASSETS.map((asset, index) => <div className="weight-row" key={asset}>
              <div className="weight-row-head">
                <label htmlFor={'practice-' + asset} style={{ color: ASSET_DETAILS[asset].color }}>{asset} weight</label>
                <strong className="weight-pct">{Math.round(weights[index] * 100)}%</strong>
              </div>
              <input id={'practice-' + asset} type="range" min={0} max={100} step={5}
                value={Math.round(weights[index] * 100)}
                onChange={event => setWeights(previous => previous.map((weight, i) =>
                  i === index ? Number(event.target.value) / 100 : weight))}
                style={{ accentColor: ASSET_DETAILS[asset].color }} />
            </div>)}
            <div className="amount-field">
              <label htmlFor="practice-spend">Spend (practice credits)</label>
              <input id="practice-spend" inputMode="decimal" value={amount} aria-invalid={Boolean(inputError)}
                onChange={event => setAmount(event.target.value)} />
            </div>
            <div className="amount-quick">
              {[['10', '10'], ['25', '25'], ['50', '50'], ['100', '100']].map(([label, value]) =>
                <button key={value} type="button" onClick={() => setAmount(value)}>{label}</button>)}
              <button type="button" onClick={() => setAmount(formatCredits(view.balance).replace(/,/g, ''))}>Max</button>
            </div>
            {inputError && <p role="alert">{inputError}</p>}
            {budget > view.balance && quote && quote.charge > view.balance
              && <p role="alert">The quote exceeds your simulation balance.</p>}
            {quote && <>
              <div className="summary-row"><span>Actual charge</span><strong>{formatCredits(quote.charge)} credits</strong></div>
              {quote.remainder > 0n && <div className="summary-row">
                <span>Unspent</span><strong>{formatCredits(quote.remainder)} credits</strong>
              </div>}
              <div className="summary-row"><span>Maximum loss</span>
                <strong>{formatCredits(maximumLoss(quote.charge, quote.payouts))} credits</strong>
              </div>
              <div className="exposure-strip" aria-label="Exposure by outcome">
                {ASSETS.map((asset, index) => weights[index] > 0
                  ? <span key={asset} title={`${asset} ${Math.round(weights[index] * 100)}%`}
                      style={{ flexGrow: weights[index], background: ASSET_DETAILS[asset].color }}>{asset}</span>
                  : null)}
              </div>
              <table className="demo-quote-table">
                <caption>Potential payouts in practice credits</caption>
                <thead><tr><th scope="col">Winner</th><th scope="col">Payout</th><th scope="col">Net P&amp;L</th></tr></thead>
                <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
                  <th scope="row">{asset}</th><td>{formatCredits(quote.payouts[index])}</td>
                  <td className={quote.payouts[index] - quote.charge > 0n ? 'pnl-up' : quote.payouts[index] - quote.charge < 0n ? 'pnl-down' : ''}>
                    {formatCredits(quote.payouts[index] - quote.charge)}
                  </td>
                </tr>)}</tbody>
              </table>
            </>}
            {actionError && <p role="alert">{actionError}</p>}
            <button type="button" className="primary-button" onClick={() => void enterPrediction()}
              disabled={!quote || quote.charge > view.balance || busy}>
              {busy ? 'Saving prediction…' : 'Place practice prediction'}
            </button>
          </> : <>
            <h2 id="practice-step">Prediction placed</h2>
            <p className="muted-note" role="status">Advance the simulated round to see how the winner and your weight affect your payout.</p>
            <div className="summary-row"><span>Amount spent</span><strong>{formatCredits(round!.charge)} credits</strong></div>
            {actionError && <p role="alert">{actionError}</p>}
            <button type="button" className="primary-button" disabled={busy} onClick={() => void settle()}>
              {busy ? 'Settling…' : 'Settle simulated round'}
            </button>
          </>}
        </section>

        <section className="position-card practice-card" aria-labelledby="practice-portfolio">
          <h2 id="practice-portfolio">Practice Portfolio</h2>
          <div className="summary-row"><span>Practice balance</span><strong>{formatCredits(balance)} credits</strong></div>
          {(round || settled) ? <>
            <p className="muted-note">{(round ?? settled)!.weights.flatMap((weight, index) =>
              weight > 0 ? [ASSETS[index] + ' ' + Math.round(weight * 100) + '%'] : []).join(' · ')}</p>
            <div className="summary-row"><span>Amount spent</span><strong>{formatCredits((round ?? settled)!.charge)} credits</strong></div>
            {round ? <p className="muted-note">Awaiting simulated settlement</p> : <>
              <p className="muted-note" role="status">{winner} won with the highest simulated return.</p>
              <div className="summary-row"><span>Payout credited</span><strong>{formatCredits(settledPayout ?? 0n)} credits</strong></div>
              <div className="summary-row"><span>Net P&amp;L</span><strong className={(settledPayout ?? 0n) - settled!.charge > 0n ? 'pnl-up' : (settledPayout ?? 0n) - settled!.charge < 0n ? 'pnl-down' : ''}>
                {formatCredits((settledPayout ?? 0n) - settled!.charge)} credits</strong></div>
              <table className="demo-quote-table sim-returns">
                <caption>Simulated percentage returns</caption>
                <thead><tr><th scope="col">Asset</th><th scope="col">Return</th></tr></thead>
                <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
                  <td>{asset}</td>
                  <td className={settled!.returns[index] > 0 ? 'pnl-up' : settled!.returns[index] < 0 ? 'pnl-down' : ''}>
                    {settled!.returns[index] > 0 ? '+' : ''}{settled!.returns[index].toFixed(1)}%
                  </td>
                </tr>)}</tbody>
              </table>
              <button type="button" className="secondary-button" onClick={resetWeights}>Try another practice round</button>
            </>}
          </> : <p className="muted-note">Your simulation result will appear here. It is saved on this device.</p>}
          {history.length > 1 && <details className="sim-history">
            <summary>Simulation history ({history.length})</summary>
            <ul>{history.map(round => <li key={round.id}>
              Round {round.id} · {round.winner} won · net {formatCredits((round.payouts[ASSETS.indexOf(round.winner)] ?? 0n) - round.charge)} credits
            </li>)}</ul>
          </details>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </div>
  </main>;
}
