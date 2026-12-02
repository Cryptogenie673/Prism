
export const LIQUIDITY = 100;

export function cost(q: number[]): number {
  const max = Math.max(...q);

  const sum = q.reduce(
    (total, value) =>
      total + Math.exp((value - max) / LIQUIDITY),
    0
  );

  return max + LIQUIDITY * Math.log(sum);
}

export function probabilities(q: number[]): number[] {
  const max = Math.max(...q);

  const values = q.map(
    value => Math.exp((value - max) / LIQUIDITY)
  );

  const total = values.reduce((a, b) => a + b, 0);

  return values.map(value => value / total);
}

export function calculateTrade(
  q: number[],
  selected: number[],
  quantity: number
) {
  const newQ = q.map((value, index) =>
    selected.includes(index)
      ? value + quantity
      : value
  );

  return {
    cost: cost(newQ) - cost(q),
    newQ,
    probabilities: probabilities(newQ)
  };
}

export function combinedProbability(
  q: number[],
  selected: number[]
): number {
  const prices = probabilities(q);

  return prices.reduce(
    (total, price, index) =>
      total + (selected.includes(index) ? price : 0),
    0
  );
}

export function weightedValue(
  q: number[],
  weights: number[]
): number {
  const prices = probabilities(q);

  return prices.reduce(
    (total, price, index) =>
      total + price * weights[index],
    0
  );
}

export function calculateWeightedTrade(
  q: number[],
  weights: number[],
  quantity: number
) {
  if (
    weights.length !== q.length ||
    weights.some(w => !Number.isFinite(w) || w < 0 || w > 1) ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    throw new Error('Invalid weighted prediction');
  }

  const newQ = q.map(
    (value, index) =>
      value + weights[index] * quantity
  );

  return {
    cost: cost(newQ) - cost(q),
    newQ,
    probabilities: probabilities(newQ)
  };
}

export function weightedPayout(
  weights: number[],
  quantity: number,
  winner: number
): number {
  return quantity * weights[winner];
}
