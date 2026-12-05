import { probabilities } from '../lmsr.ts';
import { formatAmount, parseAmount } from '../tradeAmounts.ts';

export const LAMPORTS_PER_SOL = 1_000_000_000n;
export const LAMPORTS_PER_SHARE = 10_000_000n;
export const TICKS_PER_SHARE = 10_000n;
export const MAX_U64 = 2n ** 64n - 1n;
export const MAX_TRADING_SLOTS = 7_776_000n;
export const RESOLUTION_WINDOW = 216_000n;
const MAX_QUANTITY = 1_000n;
const MAX_EXPOSURE = 100_000n * TICKS_PER_SHARE;
const solUnit = { label: 'SOL', decimals: 9, max: MAX_U64 };

const minSeeds = [0n, 0n, 693_147_181n, 1_098_612_289n, 1_386_294_362n];
const publicGenesisPrefixes = ['EtWTRABZaYq6iMfeYKouRu166VU2xqa1', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z'];

export interface LocalConfig {
  endpoint: string; genesis: string; programSha256: string;
  // Absent means the strict local-validator mode. 'devnet' pins an upgrade authority instead of immutability.
  network?: 'local' | 'devnet'; upgradeAuthority?: string;
}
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

// Price protection for a buy. A quote is a snapshot; other traders can move the price before this transaction lands.
// The buyer allows the charge to rise by up to this much. Only the real on-chain price is ever charged, never the maximum.
export const PRICE_MOVE_ALLOWANCE_BPS = 200n; // 2%
export function maxCharge(cost: bigint): bigint {
  if (cost < 0n) throw new Error('A charge cannot be negative.');
  const total = cost + (cost * PRICE_MOVE_ALLOWANCE_BPS + 9_999n) / 10_000n;
  return total > MAX_U64 ? MAX_U64 : total;
}

export function fundedTradeCap(quotedCharge: bigint, spend: bigint): bigint {
  if (quotedCharge < 0n || spend > MAX_U64 || quotedCharge > spend) throw new Error('The quote exceeds the trading budget.');
  const allowance = maxCharge(quotedCharge);
  return allowance < spend ? allowance : spend;
}

const base58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Devnet mode (test SOL only). Everything must be pinned explicitly, so a typo cannot point funded trading at mainnet:
// the genesis hash must be devnet's, the RPC must be https, and the deployed program must match the reviewed binary
// hash and the expected upgrade authority. The page may be served from any host (for example Vercel).
export function devnetConfig(endpoint?: string, genesis?: string, programSha256?: string, upgradeAuthority?: string): LocalConfig | null {
  if (!endpoint || !genesis || !programSha256 || !upgradeAuthority ||
    !base58.test(genesis) || !genesis.startsWith(publicGenesisPrefixes[0]) ||
    !/^[a-f0-9]{64}$/i.test(programSha256) || !base58.test(upgradeAuthority)) return null;
  try {
    const url = new URL(endpoint);
    // An API key in the path or query is normal for RPC providers, so they are allowed. Credentials and fragments are not.
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash) return null;
    return { network: 'devnet', endpoint: url.href, genesis, programSha256: programSha256.toLowerCase(), upgradeAuthority };
  } catch {
    return null;
  }
}

// A redeployed program can leave zero padding after the binary. Hash the binary without trailing zeros, so the
// same rule can be applied to the .so file before deployment (see tools/program-hash.ts).
export function trimTrailingZeros(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end);
}

export function formatSol(value: bigint): string {
  return formatAmount(value, solUnit.decimals) + ' SOL';
}

export function spendableRpcLamports(value: number): bigint {
  if (!Number.isInteger(value) || value < 0) throw new Error('The local RPC returned an invalid lamport balance.');
  // web3.js exposes RPC lamport balances as Number. Use a lower bound when the integer lost precision.
  return BigInt(value) - (Number.isSafeInteger(value) ? 0n : BigInt(Math.ceil(value * Number.EPSILON)));
}

export function parseSol(input: string): bigint {
  return parseAmount(input, solUnit);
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

export function maxFundedQuantity(exposures: bigint[], weights: number[]): bigint {
  return weights.reduce((limit, weight, i) => {
    if (weight === 0) return limit;
    const available = (MAX_EXPOSURE - exposures[i]) / BigInt(weight);
    return available < limit ? available : limit;
  }, MAX_QUANTITY);
}

export async function findFundedBudgetQuote<T extends { cost: bigint; sequence: bigint }>(
  budget: bigint, limit: bigint, sequence: bigint,
  quoteShares: (quantity: bigint) => Promise<T>, signal?: AbortSignal
) {
  if (budget <= 0n) return null;
  let low = 1n;
  let high = limit;
  let best: { quantity: bigint; quote: T } | null = null;
  while (low <= high) {
    signal?.throwIfAborted();
    const quantity = (low + high) / 2n;
    const quote = await quoteShares(quantity);
    signal?.throwIfAborted();
    if (quote.sequence !== sequence) throw new Error('Another trade changed the market. Refresh and get a new quote.');
    if (quote.cost <= budget) {
      best = { quantity, quote };
      if (quote.cost === budget) break;
      low = quantity + 1n;
    } else {
      high = quantity - 1n;
    }
  }
  return best;
}

export function payout(ticks: bigint): bigint {
  return ticks * (LAMPORTS_PER_SHARE / TICKS_PER_SHARE);
}

export function fundedProbabilities(exposures: bigint[], weights: number[], quantity: bigint, outcomes: number) {
  const toShares = (ticks: bigint) => Number(ticks) / Number(TICKS_PER_SHARE);
  const before = exposures.slice(0, outcomes);
  const after = before.map((value, i) => value + quantity * BigInt(weights[i]));
  return { before: probabilities(before.map(toShares)), after: probabilities(after.map(toShares)) };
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
