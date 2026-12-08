import { ASSETS } from './assets.ts';
import type { LivePrices } from './priceFeeds.ts';

export function PriceFeedStatus({ live, lastLive, unavailable }: {
  live: LivePrices | null | undefined;
  lastLive: LivePrices | null | undefined;
  unavailable: boolean;
}) {
  const snapshot = live ?? lastLive;
  const observedAt = snapshot ? Math.min(...ASSETS.map(asset => snapshot.observedAt[asset])) : null;
  const timestamp = observedAt === null ? null : new Date(observedAt).toISOString();
  return <div className="price-feed-status">
    <span role="status" className={`market-status feed-badge ${live ? 'feed-live' : ''}`}>
      {live ? `Live · ${live.source} · ${live.quote}`
        : unavailable ? 'Live prices unavailable' : 'Loading live prices…'}
    </span>
    {snapshot && timestamp && <small>
      {live ? 'Snapshot as of ' : `Last verified quote · ${snapshot.source} · ${snapshot.quote} · `}
      <time dateTime={timestamp}>{live ? timestamp.slice(11, 19) : timestamp.slice(0, 19).replace('T', ' ')} UTC</time>
    </small>}
    {live?.source === 'CoinGecko' && <small>Indicative prices only</small>}
  </div>;
}
