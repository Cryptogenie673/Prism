import { clusterApiUrl } from '@solana/web3.js';
import { devnetConfig, type LocalConfig } from './funded/model.ts';

export type NetworkEnv = Record<string, string | undefined>;

// One devnet RPC setting for the wallet adapter and the funded client. VITE_DEVNET_RPC is the
// configurable endpoint already used by the demo; funded mode must use the same endpoint so the
// wallet connection and the funded client cannot silently disagree about which devnet node they use.
export function devnetRpc(env: NetworkEnv): string {
  const configured = env.VITE_DEVNET_RPC;
  if (!configured) return clusterApiUrl('devnet');
  try {
    const url = new URL(configured);
    // Apply the same transport rules as devnetConfig in funded/model.ts so the wallet adapter
    // cannot be silently pointed at a plaintext, credentialed or fragment-bearing endpoint.
    // API keys in the path/query are normal for RPC providers, so they stay allowed.
    // The funded client still owns the devnet identity checks (genesis prefix, program hash,
    // upgrade authority); this only guards the endpoint that both clients use.
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash) {
      return clusterApiUrl('devnet');
    }
    return url.href;
  } catch {
    return clusterApiUrl('devnet');
  }
}

export function devnetFundedConfig(env: NetworkEnv): LocalConfig | null {
  return devnetConfig(
    devnetRpc(env),
    env.VITE_FUNDED_DEVNET_GENESIS,
    env.VITE_FUNDED_DEVNET_PROGRAM_SHA256,
    env.VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY
  );
}
