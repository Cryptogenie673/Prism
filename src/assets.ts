export const ASSETS = ['SOL', 'BTC', 'ETH', 'BNB'] as const;
export type Asset = typeof ASSETS[number];

export const ASSET_DETAILS: Record<Asset, { name: string; color: string }> = {
  SOL: { name: 'Solana', color: '#c5f36b' },
  BTC: { name: 'Bitcoin', color: '#f7931a' },
  ETH: { name: 'Ethereum', color: '#8495ff' },
  BNB: { name: 'BNB', color: '#f3ba2f' },
};
