import { ASSETS, type Asset } from './assets.ts';
import type { DemoMarket } from './demoMarkets.ts';
import { bestPerformerOdds } from './fuzzy.ts';
import type { LivePrices } from './priceFeeds.ts';
import { maximumLoss } from './tradeAmounts.ts';
import { DEFAULT_CORR, DEFAULT_VOL } from './tradingHelper.ts';

export function estimateDemoWinner(
  opening: DemoMarket['open'], endsAt: number, live: LivePrices | null,
) {
  if (!opening || !live || opening.quote !== live.quote || opening.venue !== `${live.source} spot`) return null;
  const times = ASSETS.map(asset => live.observedAt[asset]);
  const asOf = Math.max(...times);
  if (times.some(time => !Number.isFinite(time) || time < opening.boundary) || asOf >= endsAt) return null;
  if (ASSETS.some(asset => !Number.isFinite(live.prices[asset]) || live.prices[asset] <= 0)) return null;

  const startPrices = Object.fromEntries(ASSETS.map(asset =>
    [asset, Number(opening.prices[asset]) / 1e8])) as Record<Asset, number>;
  return bestPerformerOdds({
    assets: ASSETS, startPrices, prices: live.prices,
    vols: DEFAULT_VOL, corr: DEFAULT_CORR, secondsLeft: (endsAt - asOf) / 1000, paths: 10_000,
  }).probs;
}

export function demoTradeRisk(charge: bigint, payouts: readonly bigint[], modelOdds: readonly number[] | null) {
  const net = payouts.map(payout => payout - charge);
  // Average the actual rounded outcomes. Center around an exact payout so equal payouts have exact EV.
  const expectedValue = modelOdds && net.reduce((sum, value, index) =>
    sum + Number(value - net[0]) * modelOdds[index], Number(net[0]));
  return {
    net, expectedValue, fairValue: expectedValue === null ? null : expectedValue + Number(charge),
    maxLoss: maximumLoss(charge, payouts),
    maxProfit: net.reduce((highest, value) => value > highest ? value : highest, 0n),
  };
}
