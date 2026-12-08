import { useMemo } from 'react';
import { ASSETS } from './assets.ts';
import { countdown, positionResult, TIMEFRAMES, type DemoLedger } from './demoMarkets.ts';
import { demoPayout, formatCredits } from './demoTrade.ts';
import PredictionRiskPanel from './PredictionRiskPanel.tsx';
import { estimateDemoWinner } from './demoRiskModel.ts';
import { probabilities } from './lmsr.ts';
import type { LivePrices } from './priceFeeds.ts';
import { SettlementDetails } from './SettlementDetails.tsx';
import { EquityCurve } from './EquityCurve.tsx';

export default function DemoPortfolio({ ledger, now, globalLive, usLive, krakenLive, onMarkets }: {
  ledger: DemoLedger; now: number; onMarkets: () => void;
  globalLive: LivePrices | null; usLive: LivePrices | null; krakenLive: LivePrices | null;
}) {
  const entries = useMemo(() => ledger.positions.map(position => {
    const market = ledger.markets[position.marketId];
    return { position, market, result: positionResult(position, market) };
  }), [ledger]);
  const outlooks = useMemo(() => {
    const byMarket = new Map<string, { marketOdds: number[]; modelOdds: number[] | null }>();
    for (const { market, result } of entries) {
      if (result.payout !== null || byMarket.has(market.id)) continue;
      const live = market.open && {
        'Binance spot': globalLive, 'Binance.US spot': usLive, 'Kraken spot': krakenLive,
      }[market.open.venue];
      byMarket.set(market.id, {
        marketOdds: probabilities(market.q),
        modelOdds: estimateDemoWinner(market.open, market.endsAt, live),
      });
    }
    return byMarket;
  }, [entries, globalLive, usLive, krakenLive]);
  let realizedGains = 0n;
  let realizedLosses = 0n;
  let wins = 0;
  let settled = 0;
  for (const { result } of entries) {
    if (result.net === null || result.status === 'Refunded') continue;
    settled++;
    if (result.net > 0n) {
      wins++;
      realizedGains += result.net;
    } else {
      realizedLosses -= result.net;
    }
  }

  return <section className="portfolio-page">
    <h1>Portfolio</h1>
    <div className="portfolio-stats">
      <div><small>Available balance</small><h2>{formatCredits(ledger.balance)}</h2></div>
      <div><small>Realized profits</small><h2>{formatCredits(realizedGains)}</h2></div>
      <div><small>Realized losses</small><h2>{formatCredits(realizedLosses)}</h2></div>
      <div><small>Win rate</small><h2>{settled ? `${(wins / settled * 100).toFixed(1)}%` : '—'}</h2>
        <small>{wins} of {settled} settled · refunds excluded</small>
      </div>
    </div>

    <EquityCurve ledger={ledger} />

    {!entries.length && <div className="empty-state">
      <h3>No positions yet</h3>
      <p>Your purchased predictions will appear here.</p>
      <button onClick={onMarkets}>Explore markets</button>
    </div>}

    {entries.map(({ position, market, result }) => {
      const outlook = outlooks.get(market.id);
      const expired = now >= market.endsAt;
      return <article className="position-card" key={position.id}>
          <div className="section-heading">
            <h3>{position.name}</h3>
            <span className="market-status">{result.status}</span>
          </div>
          <p className="muted-note">
            {TIMEFRAMES[market.timeframe].label} · {new Date(market.endsAt).toISOString().slice(0, 16).replace('T', ' ')} UTC
            {result.status === 'Active' && (now < market.endsAt
              ? ` · ${countdown(market.endsAt, now)} remaining` : ' · Awaiting settlement')}
          </p>
          {market.resolution?.kind === 'winner' && <p>Winner: {market.resolution.winner}</p>}
          {market.resolution?.kind === 'void' && <p>
            {market.resolution.reason === 'tie' ? 'Tie at the top' : 'Reliable settlement prices unavailable'}
          </p>}
          <div className="summary-row"><span>Shares</span><strong>{position.shares}</strong></div>
          <div className="summary-row"><span>Amount spent</span><strong>{formatCredits(position.cost)} credits</strong></div>
          {result.payout === null ? outlook && <PredictionRiskPanel charge={position.cost}
            payouts={ASSETS.map((_, i) => demoPayout(position.weights, position.shares, i))}
            marketOdds={outlook.marketOdds} modelOdds={expired ? null : outlook.modelOdds} expired={expired} /> : <>
            <div className="summary-row">
              <span>{result.status === 'Refunded' ? 'Refund credited' : 'Payout credited'}</span>
              <strong>{formatCredits(result.payout)} credits</strong>
            </div>
            <div className="summary-row"><span>Net P&amp;L</span><strong className={result.net! > 0n ? 'pnl-up' : result.net! < 0n ? 'pnl-down' : ''}>{formatCredits(result.net)} credits</strong></div>
          </>}
          <SettlementDetails market={market} position={position} />
      </article>;
    })}
  </section>;
}
