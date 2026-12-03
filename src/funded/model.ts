export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const LAMPORTS_PER_SHARE = 10_000_000n;
export const TICKS_PER_SHARE = 10_000n;
export const MAX_U64 = 2n ** 64n - 1n;
export const MAX_TRADING_SLOTS = 7_776_000n;
export const RESOLUTION_WINDOW = 216_000n;

const minSeeds = [0n, 0n, 693_147_181n, 1_098_612_289n, 1_386_294_362n];
const publicGenesisPrefixes = ['EtWTRABZaYq6iMfeYKouRu166VU2xqa1', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z'];

export interface LocalConfig { endpoint: string; genesis: string; programSha256: string }
export interface MarketState {
  status: 'open' | 'resolved' | 'cancelled';
  sponsor: string;
  closeSlot: bigint;
  deadline: bigint;
  sequence: bigint;
  winner: number | null;
}
export interface PositionState {
  claimed: boolean;
  paid: bigint;
  exposures: bigint[];
}

export function localConfig(host: string, endpoint?: string, genesis?: string, programSha256?: string): LocalConfig | null {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host) ||
    !endpoint || !genesis || !programSha256 ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(genesis) ||
    publicGenesisPrefixes.some(prefix => genesis.startsWith(prefix)) ||
    !/^[a-f0-9]{64}$/i.test(programSha256)) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return { endpoint: url.origin, genesis, programSha256: programSha256.toLowerCase() };
  } catch {
    return null;
  }
}

export function formatSol(value: bigint): string {
  const whole = value / LAMPORTS_PER_SOL;
  const decimals = String(value % LAMPORTS_PER_SOL).padStart(9, '0').replace(/0+$/, '');
  return whole + (decimals ? '.' + decimals : '') + ' SOL';
}

export function spendableRpcLamports(value: number): bigint {
  if (!Number.isInteger(value) || value < 0) throw new Error('The local RPC returned an invalid lamport balance.');
  // web3.js exposes RPC lamport balances as Number. Use a lower bound when the integer lost precision.
  return BigInt(value) - (Number.isSafeInteger(value) ? 0n : BigInt(Math.ceil(value * Number.EPSILON)));
}

export function parseSol(input: string): bigint {
  if (!/^\d{1,20}(?:\.\d{1,9})?$/.test(input.trim())) throw new Error('Enter SOL with up to nine decimal places.');
  const [whole, fraction = ''] = input.trim().split('.');
  const value = BigInt(whole) * LAMPORTS_PER_SOL + BigInt(fraction.padEnd(9, '0'));
  if (value > MAX_U64) throw new Error('SOL amount is too large.');
  return value;
}

export function parseUnsigned(input: string, maximum: bigint, label: string): bigint {
  if (!/^\d{1,20}$/.test(input.trim())) throw new Error(label + ' must be a whole number.');
  const value = BigInt(input.trim());
  if (value > maximum) throw new Error(label + ' exceeds the supported limit.');
  return value;
}

export function minimumSeed(outcomes: number): bigint {
  if (outcomes < 2 || outcomes > 4) throw new Error('Enter two to four outcomes.');
  return minSeeds[outcomes];
}

export function selectionWeights(values: string[], outcomes: number): number[] {
  const weights = Array.from({ length: 4 }, (_, i) => {
    if (i >= outcomes) return 0;
    const value = values[i] ?? '0';
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) throw new Error('Use 0–100% with at most two decimal places.');
    const [whole, fraction = ''] = value.split('.');
    const bps = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (bps > 10_000) throw new Error('Weights must be between 0% and 100%.');
    return bps;
  });
  if (!weights.some(Boolean)) throw new Error('Select at least one outcome.');
  return weights;
}

export function quoteCap(cost: bigint, toleranceBps: bigint): bigint {
  if (toleranceBps < 0n || toleranceBps > 1_000n) throw new Error('Slippage must be between 0% and 10%.');
  const maximum = (cost * (10_000n + toleranceBps) + 9_999n) / 10_000n;
  if (maximum > MAX_U64) throw new Error('Maximum cost exceeds the supported limit.');
  return maximum;
}

export function payout(ticks: bigint): bigint {
  return ticks * (LAMPORTS_PER_SHARE / TICKS_PER_SHARE);
}

export function priceImpact(exposures: bigint[], weights: number[], quantity: bigint, outcomes: number): number[] {
  function probabilities(values: number[]) {
    const peak = Math.max(...values);
    const terms = values.map(value => Math.exp((value - peak) / 1_000_000));
    const sum = terms.reduce((total, term) => total + term, 0);
    return terms.map(term => term / sum);
  }
  const before = exposures.slice(0, outcomes).map(Number);
  const after = probabilities(before.map((value, i) => value + Number(quantity) * weights[i]));
  return probabilities(before).map((value, i) => (after[i] - value) * 100);
}

export function marketActions(market: MarketState, slot: bigint, wallet?: string) {
  const isSponsor = Boolean(wallet && wallet === market.sponsor);
  const open = market.status === 'open';
  return {
    buy: open && slot < market.closeSlot,
    resolve: open && isSponsor && slot >= market.closeSlot && slot < market.deadline,
    cancel: open && Boolean(wallet) && (slot >= market.deadline || (isSponsor && market.sequence === 0n)),
    withdraw: !open && isSponsor,
    status: open ? slot < market.closeSlot ? 'Trading open' : slot < market.deadline ? 'Awaiting resolution' : 'Cancellation available'
      : market.status === 'resolved' ? 'Resolved' : 'Cancelled'
  };
}

export function entitlement(market: MarketState, position: PositionState): bigint | null {
  if (position.claimed || market.status === 'open') return null;
  if (market.status === 'cancelled') return position.paid;
  if (market.winner === null || position.exposures[market.winner] === undefined) throw new Error('Invalid winning outcome in market data.');
  return payout(position.exposures[market.winner]);
}
