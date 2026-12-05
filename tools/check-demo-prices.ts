import assert from 'node:assert/strict';
import { ASSETS } from '../src/assets.ts';
import { applyMarketEvidence, emptyDemoLedger, ensureMarkets, marketFor, placeDemoTrade } from '../src/demoMarkets.ts';
import { fetchBoundaryPrices, fetchLivePrices } from '../src/priceFeeds.ts';

const close = marketFor('5m', Date.now() - 2_000).startsAt;
const market = marketFor('5m', close - 1);

function details(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return [error.message, error.cause && details(error.cause)].filter(Boolean).join(' · ');
}

const probes = ['data-api.binance.vision', 'api.binance.com', 'api.binance.us'].map(host =>
  new URL(`https://${host}/api/v3/klines?symbol=BNBUSDT&interval=1m&startTime=${close - 60_000}&endTime=${close - 1}&limit=1`));
probes.push(new URL(`https://api.kraken.com/0/public/OHLC?pair=BNBUSD&interval=5&since=${close / 1000 - 600}`));
await Promise.all(probes.map(async url => {
  const host = url.hostname;
  try {
    const response = await fetch(url, {
      headers: { Origin: 'http://127.0.0.1:5173' },
      signal: AbortSignal.timeout(12_000),
    });
    const cors = response.headers.get('Access-Control-Allow-Origin');
    const limit = response.headers.get('Retry-After') ?? response.headers.get('X-MBX-USED-WEIGHT-1M');
    console.log(host, `HTTP ${response.status}`, `CORS: ${cors ?? 'absent'}`, `rate header: ${limit ?? 'absent'}`);
    if (!response.ok) console.log((await response.text()).slice(0, 240));
  } catch (error) {
    console.log(host, details(error));
  }
}));

const [settlement] = await Promise.allSettled([
  (async () => {
    const open = await fetchBoundaryPrices(market.startsAt);
    const end = await fetchBoundaryPrices(market.endsAt, undefined, open.venue);
    const ledger = applyMarketEvidence(ensureMarkets(emptyDemoLedger(), market.startsAt), market.id, open, null, market.startsAt);
    const traded = placeDemoTrade(ledger, market.id, 0, 1_000n, [1, 0, 0, 0], 'SOL', market.startsAt + 1);
    const settled = applyMarketEvidence(traded, market.id, null, end, Date.now());
    const resolution = settled.markets[market.id].resolution;
    assert.ok(resolution?.kind === 'winner' || (resolution?.kind === 'void' && resolution.reason === 'tie'));
    assert.equal(applyMarketEvidence(settled, market.id, null, end, Date.now()), settled);
    return { open, end, resolution, balance: settled.balance };
  })(),
]);
const [live] = await Promise.allSettled([
  fetchLivePrices(ASSETS, undefined, settlement.status === 'fulfilled' ? settlement.value.open.venue : undefined),
]);
if (live.status === 'fulfilled') console.log('Current observations', live.value);
else console.error('Current prices unavailable', details(live.reason));
if (settlement.status === 'fulfilled') console.log('Historical market settled using exchange data', settlement.value);
else console.error('Historical settlement verification failed', details(settlement.reason));
if (settlement.status === 'rejected' || live.status === 'rejected') process.exitCode = 1;
