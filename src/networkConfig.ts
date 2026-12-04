import { clusterApiUrl } from '@solana/web3.js';
import { devnetConfig, type LocalConfig } from './funded/model.ts';

export type NetworkEnv = Record<string, string | undefined>;

// One devnet RPC setting for the wallet adapter and the funded client. VITE_DEVNET_RPC is the
// configurable endpoint already used by the demo; funded mode must use the same endpoint so the
// wallet connection and the funded client cannot silently disagree about which devnet node they use.
export function devnetRpc(env: NetworkEnv): string {
  return env.VITE_DEVNET_RPC || clusterApiUrl('devnet');
}

export function devnetFundedConfig(env: NetworkEnv): LocalConfig | null {
  return devnetConfig(
    devnetRpc(env),
    env.VITE_FUNDED_DEVNET_GENESIS,
    env.VITE_FUNDED_DEVNET_PROGRAM_SHA256,
    env.VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY
  );
}
