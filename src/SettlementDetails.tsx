import { ASSETS } from './assets.ts';
import { formatCredits } from './demoTrade.ts';
import { positionResult, venueRuleLabels, type DemoMarket, type DemoPosition } from './demoMarkets.ts';
import { demoPayout } from './demoTrade.ts';

const price = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export function SettlementDetails({ market, position }: { market: DemoMarket; position?: DemoPosition }) {
  const resolution = market.resolution;
  if (!resolution) return null;
  const open = resolution.close;
  const winner = resolution.kind === 'winner' ? resolution.winner : null;
  const winnerPosition = winner ? ASSETS.indexOf(winner) : -1;
  const at = resolution.at;
  return <details className="settlement-details">
    <summary>How this market settled</summary>
    <p className="muted-note">Closed {new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC · rule locked at opening.</p>
    {market.open && <p className="muted-note">
      Source: {market.open.venue} · quote {market.open.quote}. {venueRuleLabels[market.open.venue]}
    </p>}
    {winner && open && <table className="demo-quote-table settlement-table">
      <caption>Opening and recorded closing prices</caption>
      <thead><tr><th scope="col">Asset</th><th scope="col">Open ({open.quote})</th><th scope="col">Close ({open.quote})</th><th scope="col">Return</th></tr></thead>
      <tbody>{ASSETS.map(asset => {
        const start = market.open ? Number(market.open.prices[asset]) / 1e8 : null;
        const end = Number(open.prices[asset]) / 1e8;
        const change = start && start > 0 ? (end / start - 1) * 100 : null;
        return <tr key={asset}>
          <th scope="row">{asset}</th>
          <td>{start !== null ? price.format(start) : '—'}</td>
          <td>{price.format(end)}</td>
          <td className={change === null ? '' : change > 0 ? 'pnl-up' : change < 0 ? 'pnl-down' : ''}>
            {change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`}
          </td>
        </tr>;
      })}</tbody>
    </table>}
    {winner && <p className="muted-note" role="status">Winner: {winner} · highest relative return; ties void and refund.</p>}
    {resolution.kind === 'void' && <p className="muted-note" role="status">
      {resolution.reason === 'tie' ? 'Voided: assets tied at the top.' : 'Voided: reliable closing prices were unavailable.'} Charges were refunded.
    </p>}
    {position && market.open && resolution.kind === 'winner' && winnerPosition >= 0 && <p className="muted-note">
      Your payout: {formatCredits(demoPayout(position.weights, position.shares, winnerPosition))} credits
      ({Math.round(position.weights[winnerPosition] * 100)}% of the full payout × {position.shares} shares). Net {formatCredits(positionResult(position, market).net ?? 0n)} credits.
    </p>}
  </details>;
}
