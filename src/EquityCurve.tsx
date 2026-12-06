import { useMemo } from 'react';
import { formatCredits, INITIAL_DEMO_BALANCE } from './demoTrade.ts';
import { positionResult, type DemoLedger } from './demoMarkets.ts';

// Reconstruct an approximate balance timeline from settled positions. The ledger stores current
// balance; this view orders each position's net result by its market close to show progress.
export function EquityCurve({ ledger }: { ledger: DemoLedger }) {
  const points = useMemo(() => {
    const settled = ledger.positions
      .map(position => ({ position, result: positionResult(position, ledger.markets[position.marketId]) }))
      .filter(entry => entry.result.net !== null && ledger.markets[entry.position.marketId].resolution)
      .map(entry => ({ at: ledger.markets[entry.position.marketId].resolution!.at, net: entry.result.net! }))
      .sort((a, b) => a.at - b.at);
    let balance = ledger.balance;
    for (const entry of settled.slice().reverse()) balance -= entry.net;
    const series = [{ at: 0, balance }];
    for (const entry of settled) {
      balance += entry.net;
      series.push({ at: entry.at, balance });
    }
    return series;
  }, [ledger]);

  if (points.length < 2) return null;
  const min = Math.min(...points.map(point => Number(point.balance)));
  const max = Math.max(...points.map(point => Number(point.balance)));
  const span = max - min || 1;
  const coords = points.map((point, index) => {
    const x = points.length === 1 ? 0 : (index / (points.length - 1)) * 600;
    const y = 200 - ((Number(point.balance) - min) / span) * 180;
    return { x, y, point };
  });
  const line = coords.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `0,220 ${line} 600,220`;
  const first = coords[0].point.balance;
  const last = coords[coords.length - 1].point.balance;
  const delta = last - first;
  return <section className="outcomes-card equity-card" aria-labelledby="equity-heading">
    <h3 id="equity-heading">Balance over settled markets</h3>
    <div className="equity-summary">
      <span>Start {formatCredits(INITIAL_DEMO_BALANCE)} credits</span>
      <strong className={delta > 0n ? 'pnl-up' : delta < 0n ? 'pnl-down' : ''}>
        {delta >= 0n ? '+' : ''}{formatCredits(delta)} net
      </strong>
    </div>
    <svg viewBox="0 0 600 220" className="equity-chart" role="img"
      aria-label={`Balance from ${formatCredits(first)} to ${formatCredits(last)} credits`}>
      <line x1="0" x2="600" y1="220" y2="220" stroke="#2a3038" strokeWidth="1" />
      <polygon points={area} className="equity-area" />
      <polyline points={line} className="equity-line" fill="none" />
    </svg>
    <details className="chart-data">
      <summary>Chart data</summary>
      <table className="demo-quote-table">
        <caption>Balance after each settled market</caption>
        <thead><tr><th scope="col">Settlement</th><th scope="col">Balance</th></tr></thead>
        <tbody>{points.slice(1).map((point, index) => <tr key={index}>
          <td>{new Date(point.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</td>
          <td>{formatCredits(point.balance)} credits</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}
