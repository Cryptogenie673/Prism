export interface AmountUnit {
  label: string;
  decimals: number;
  max: bigint;
}

export function parseAmount(input: string, unit: AmountUnit): bigint {
  const match = /^(\d{1,20})(?:\.(\d*))?$|^\.(\d+)$/.exec(input.trim());
  const fraction = match?.[2] ?? match?.[3] ?? '';
  if (!match || fraction.length > unit.decimals) {
    throw new Error(`Enter ${unit.label} with up to ${unit.decimals} decimal places.`);
  }
  const amount = BigInt((match[1] ?? '0') + fraction.padEnd(unit.decimals, '0'));
  if (amount > unit.max) throw new Error(`${unit.label} amount is too large.`);
  return amount;
}

export function formatAmount(amount: bigint, decimals: number, minimumDecimals = 0): string {
  const digits = (amount < 0n ? -amount : amount).toString().padStart(decimals + 1, '0');
  const boundary = digits.length - decimals;
  const fraction = digits.slice(boundary).replace(/0+$/, '').padEnd(minimumDecimals, '0');
  return (amount < 0n ? '-' : '') + digits.slice(0, boundary) + (fraction ? '.' + fraction : '');
}

export function maximumLoss(charge: bigint, payouts: readonly bigint[]): bigint {
  return charge - payouts.reduce((lowest, payout) => payout < lowest ? payout : lowest, charge);
}
