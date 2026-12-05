import { useState } from 'react';
import { ASSETS, ASSET_DETAILS } from './assets.ts';
import { demoPayout, formatCredits, parseCredits, quoteDemoBudget } from './demoTrade.ts';
import { probabilities } from './lmsr.ts';
import { maximumLoss } from './tradeAmounts.ts';

const STARTING_BALANCE = 10_000n;
const MARKET_Q = ASSETS.map(() => 0);
const OPENING_ODDS = probabilities(MARKET_Q);
const EXAMPLE_WEIGHTS = [0.6, 0, 1, 0];
const SIMULATED_RETURNS = [2.1, -0.4, 0.8, -1.2];
const WINNER = SIMULATED_RETURNS.indexOf(Math.max(...SIMULATED_RETURNS));

interface PracticePosition { charge: bigint; shares: number; weights: number[]; impliedOdds: number[] }
type Round =
  | { stage: 'build' }
  | { stage: 'review'; position: PracticePosition }
  | { stage: 'settled'; position: PracticePosition };

export default function PracticeMarket() {
  const [round, setRound] = useState<Round>({ stage: 'build' });
  const [weights, setWeights] = useState(EXAMPLE_WEIGHTS);
  const [amount, setAmount] = useState('10');

  let budget = 0n;
  let error = '';
  try {
    if (amount.trim()) budget = parseCredits(amount);
  } catch (problem) {
    error = problem instanceof Error ? problem.message : 'Enter a valid amount.';
  }
  const quote = round.stage === 'build' && !error ? quoteDemoBudget(MARKET_Q, weights, budget) : null;
  const position = round.stage === 'build' ? null : round.position;
  const payout = position && round.stage === 'settled' ? demoPayout(position.weights, position.shares, WINNER) : null;
  const balance = STARTING_BALANCE - (position?.charge ?? 0n) + (payout ?? 0n);

  function enterPrediction() {
    if (!quote || quote.charge > STARTING_BALANCE) return;
    setRound(previous => previous.stage === 'build'
      ? { stage: 'review', position: { charge: quote.charge, shares: quote.shares, weights, impliedOdds: quote.probabilities } }
      : previous);
  }

  return <main className="app-shell">
    <div className="dashboard practice-page">
      <div className="market-header practice-heading">
        <span className="market-status">Practice · Simulated</span>
        <h1>Try a fuzzy prediction</h1>
        <p>Use practice credits to back more than one outcome. Your weights set how much you receive if each asset wins.</p>
        <p className="practice-disclosure">Prices and returns are simulated. This round uses no wallet and has its own balance and Portfolio.</p>
      </div>

      <div className="practice-layout">
        <section className="outcomes-card practice-card" aria-labelledby="practice-step">
          {round.stage === 'build' ? <>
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
              <input id="practice-spend" inputMode="decimal" value={amount} aria-invalid={Boolean(error)}
                onChange={event => setAmount(event.target.value)} />
            </div>
            {error && <p role="alert">{error}</p>}
            {!error && budget === 0n && <p className="muted-note">Enter an amount greater than zero.</p>}
            {!weights.some(weight => weight > 0) && <p className="muted-note">Set at least one outcome weight above zero.</p>}
            {budget > STARTING_BALANCE && quote && quote.charge > STARTING_BALANCE
              && <p role="alert">The quote exceeds your practice balance.</p>}
            {quote && <>
              <div className="summary-row"><span>Actual charge</span><strong>{formatCredits(quote.charge)} credits</strong></div>
              {quote.remainder > 0n && <div className="summary-row">
                <span>Unspent</span><strong>{formatCredits(quote.remainder)} credits</strong>
              </div>}
              <div className="summary-row"><span>Maximum loss</span>
                <strong>{formatCredits(maximumLoss(quote.charge, quote.payouts))} credits</strong>
              </div>
              <table className="demo-quote-table">
                <caption>Potential payouts in practice credits</caption>
                <thead><tr><th scope="col">Winner</th><th scope="col">Payout</th><th scope="col">Net P&amp;L</th></tr></thead>
                <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
                  <th scope="row">{asset}</th><td>{formatCredits(quote.payouts[index])}</td>
                  <td>{formatCredits(quote.payouts[index] - quote.charge)}</td>
                </tr>)}</tbody>
              </table>
            </>}
            <button type="button" className="primary-button" onClick={enterPrediction}
              disabled={!quote || quote.charge > STARTING_BALANCE}>Place practice prediction</button>
          </> : round.stage === 'review' ? <>
            <h2 id="practice-step">Prediction placed</h2>
            <p className="muted-note" role="status">Advance the simulated round to see how the winner and your weight affect your payout.</p>
            <table className="demo-quote-table">
              <caption>Market-implied odds before and after your prediction</caption>
              <thead><tr><th scope="col">Asset</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
              <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
                <th scope="row">{asset}</th><td>{(OPENING_ODDS[index] * 100).toFixed(2)}%</td>
                <td>{(round.position.impliedOdds[index] * 100).toFixed(2)}%</td>
              </tr>)}</tbody>
            </table>
            <p className="muted-note">Your trade changes these odds. The highest simulated return determines the winner.</p>
            <button type="button" className="primary-button" onClick={() => setRound(previous => previous.stage === 'review'
              ? { stage: 'settled', position: previous.position } : previous)}>Settle simulated round</button>
          </> : <>
            <h2 id="practice-step">Simulated result</h2>
            <p className="muted-note" role="status">{ASSETS[WINNER]} won with the highest simulated return.</p>
            <table className="demo-quote-table">
              <caption>Simulated percentage returns</caption>
              <thead><tr><th scope="col">Asset</th><th scope="col">Return</th></tr></thead>
              <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
                <th scope="row">{asset}</th>
                <td>{SIMULATED_RETURNS[index] > 0 ? '+' : ''}{SIMULATED_RETURNS[index].toFixed(1)}%</td>
              </tr>)}</tbody>
            </table>
            <button type="button" className="primary-button" onClick={() => setRound({ stage: 'build' })}>Try another practice round</button>
          </>}
        </section>
        <section className="position-card practice-card" aria-labelledby="practice-portfolio">
          <h2 id="practice-portfolio">Practice Portfolio</h2>
          <div className="summary-row"><span>Practice balance</span><strong>{formatCredits(balance)} credits</strong></div>
          {position ? <>
            <p className="muted-note">{position.weights.flatMap((weight, index) =>
              weight > 0 ? [ASSETS[index] + ' ' + Math.round(weight * 100) + '%'] : []).join(' · ')}</p>
            <div className="summary-row"><span>Amount spent</span><strong>{formatCredits(position.charge)} credits</strong></div>
            {payout === null ? <p className="muted-note">Awaiting simulated settlement</p> : <>
              <div className="summary-row"><span>Winner weight</span><strong>{Math.round(position.weights[WINNER] * 100)}%</strong></div>
              <div className="summary-row"><span>Payout credited</span><strong>{formatCredits(payout)} credits</strong></div>
              <div className="summary-row"><span>Net P&amp;L</span><strong>{formatCredits(payout - position.charge)} credits</strong></div>
            </>}
          </> : <p className="muted-note">Your practice result will appear here.</p>}
        </section>
      </div>
    </div>
  </main>;
}
