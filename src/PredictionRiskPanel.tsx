import { ASSETS } from './assets.ts';
import { formatCredits } from './demoTrade.ts';
import { demoTradeRisk } from './demoRiskModel.ts';

const oddsLabel = (probability: number) => `${(probability * 100).toFixed(1)}%`;
const modelOddsLabel = (probability: number) =>
  probability < 0.001 ? '<0.1%' : probability > 0.999 ? '>99.9%' : oddsLabel(probability);
const modelCredits = (cents: number | null) =>
  cents === null ? 'Unavailable' : `${formatCredits(BigInt(Math.round(cents)))} credits`;

const pnlClass = (value: bigint) => value > 0n ? 'pnl-up' : value < 0n ? 'pnl-down' : '';

export default function PredictionRiskPanel({ charge, payouts, marketOdds, modelOdds, quotedOdds, expired = false }: {
  charge: bigint;
  payouts: readonly bigint[];
  marketOdds: readonly number[];
  modelOdds: readonly number[] | null;
  quotedOdds?: readonly number[];
  expired?: boolean;
}) {
  const risk = demoTradeRisk(charge, payouts, modelOdds);
  return <div className="demo-trading-helper">
    <div className="summary-row">
      <span>Maximum possible loss</span><strong>{formatCredits(risk.maxLoss)} credits</strong>
    </div>
    <div className="summary-row">
      <span>Maximum potential profit</span><strong className="pnl-up">{formatCredits(risk.maxProfit)} credits</strong>
    </div>
    {quotedOdds && <div className="summary-row">
      <span>Market-implied odds are set by trades</span><strong>live</strong>
    </div>}
    <table className="demo-quote-table">
      <caption>{quotedOdds ? 'If this trade executes (credits)' : 'If the market settles with a winner (credits)'}</caption>
      <thead><tr><th scope="col">Winner</th>{quotedOdds && <th scope="col">LMSR after buy</th>}
        <th scope="col">Payout</th><th scope="col">Net P&amp;L</th></tr></thead>
      <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
        <th scope="row">{asset}</th>
        {quotedOdds && <td>{(quotedOdds[index] * 100).toFixed(2)}%</td>}
        <td>{formatCredits(payouts[index])}</td>
        <td className={pnlClass(risk.net[index])}>{formatCredits(risk.net[index])}</td>
      </tr>)}</tbody>
    </table>
    <details className="helper-details">
      <summary>Trading Helper <span>{risk.expectedValue === null
        ? 'Fair value and risk' : `Expected net ${modelCredits(risk.expectedValue)}`}</span></summary>
      <div className="summary-row"><span>Model fair value</span><strong>{modelCredits(risk.fairValue)}</strong></div>
      <div className="summary-row"><span>Expected value (net)</span><strong>{modelCredits(risk.expectedValue)}</strong></div>
      <table className="demo-quote-table">
        <caption>Chance of finishing first</caption>
        <thead><tr><th scope="col">Asset</th><th scope="col">Market (LMSR)</th><th scope="col">Model estimate</th></tr></thead>
        <tbody>{ASSETS.map((asset, index) => <tr key={asset}>
          <th scope="row">{asset}</th><td>{oddsLabel(marketOdds[index])}</td>
          <td>{modelOdds ? modelOddsLabel(modelOdds[index]) : '—'}</td>
        </tr>)}</tbody>
      </table>
      <p>Trades set the LMSR odds. The model simulates price moves using assumed volatility and correlation. Even a positive expected value can end in a loss.</p>
      <p>{expired ? 'The market has closed. The recorded settlement prices determine the result.'
        : modelOdds ? 'Fair value is the model’s average gross payout. Expected value subtracts the actual charge. Both assume the market settles with a winner.'
          : 'Estimates need fresh prices from the market’s opening exchange and quote currency.'}</p>
      <p>Confidence weights change the payout if an asset wins. A low-weight winner can still leave you with a loss. If the market is voided, your charge is refunded.</p>
    </details>
  </div>;
}
