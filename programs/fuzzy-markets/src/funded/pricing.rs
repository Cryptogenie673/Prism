use anchor_lang::prelude::*;

use super::FundedError;

pub const TICKS_PER_SHARE: u64 = 10_000;
pub const LAMPORTS_PER_TICK: u64 = 1_000;
pub const MAX_EXPOSURE: u64 = 100_000 * TICKS_PER_SHARE;

const LIQUIDITY_SHARES: u64 = 100;
const TICKS_PER_B: u64 = LIQUIDITY_SHARES * TICKS_PER_SHARE;
const LAMPORTS_PER_B: u128 = TICKS_PER_B as u128 * LAMPORTS_PER_TICK as u128;
const SCALE_BITS: u32 = 60;
const SCALE: u128 = 1 << SCALE_BITS;
const MAX_ROUNDING_LAMPORTS: u64 = 2;

#[derive(Clone, Copy)]
struct Bounds {
    lo: u128,
    hi: u128,
}

impl Bounds {
    const ONE: Self = Self {
        lo: SCALE,
        hi: SCALE,
    };

    // Both operands are at most one. Products fit u128 because SCALE² < u128::MAX.
    fn unit_mul(self, other: Self) -> Self {
        Self {
            lo: (self.lo * other.lo) >> SCALE_BITS,
            hi: (self.hi * other.hi + SCALE - 1) >> SCALE_BITS,
        }
    }

    fn divide_unit(self, divisor: u64) -> Self {
        Self {
            lo: (self.lo as u64 / divisor) as u128,
            hi: (self.hi as u64).div_ceil(divisor) as u128,
        }
    }
}

fn exp_neg(distance_ticks: u64) -> Bounds {
    if distance_ticks == 0 {
        return Bounds::ONE;
    }
    // exp(-48) < 2^-60, so zero and one scale unit enclose the entire tail.
    if distance_ticks >= 48 * TICKS_PER_B {
        return Bounds { lo: 0, hi: 1 };
    }

    // Reduce to x < 3/8, then square seven times. Bound the initial conversion.
    const DENOMINATOR: u128 = TICKS_PER_B as u128 * 128;
    let numerator = distance_ticks as u128 * SCALE;
    let x = Bounds {
        lo: numerator / DENOMINATOR,
        hi: numerator.div_ceil(DENOMINATOR),
    };
    let mut term = Bounds::ONE;
    let mut sum = Bounds::ONE;
    let mut lower = 0;
    for n in 1..=16 {
        term = term.unit_mul(x).divide_unit(n);
        if n % 2 == 0 {
            sum.lo += term.lo;
            sum.hi += term.hi;
        } else {
            sum.lo -= term.hi;
            sum.hi -= term.lo;
            lower = sum.lo;
        }
    }
    // Odd and even partial sums bound the alternating series.
    let mut result = Bounds {
        lo: lower,
        hi: sum.hi.min(SCALE),
    };
    for _ in 0..7 {
        result = result.unit_mul(result);
    }
    result
}

fn log_sum(sum: Bounds) -> Bounds {
    // For a sum in [1, 4], z = (sum - 1)/(sum + 1) is in [0, 3/5].
    let z = Bounds {
        lo: (sum.lo - SCALE) * SCALE / (sum.lo + SCALE),
        hi: ((sum.hi - SCALE) * SCALE).div_ceil(sum.hi + SCALE),
    };
    let z_squared = z.unit_mul(z);
    let mut power = z;
    let mut result = Bounds { lo: 0, hi: 0 };
    for n in 0..32 {
        let term = power.divide_unit(2 * n + 1);
        result.lo += term.lo;
        result.hi += term.hi;
        power = power.unit_mul(z_squared);
    }
    // log(sum) = 2 atanh(z). Bound the omitted series by 2*z^65/(1-z²) <= 4*z^65.
    Bounds {
        lo: 2 * result.lo,
        hi: 2 * result.hi + 4 * power.hi,
    }
}

fn potential(exposures: &[u64]) -> Bounds {
    let max = exposures.iter().copied().max().unwrap_or(0);
    let mut sum = Bounds { lo: 0, hi: 0 };
    for &exposure in exposures {
        let term = exp_neg(max - exposure);
        sum.lo += term.lo;
        sum.hi += term.hi;
    }
    let log = log_sum(sum);
    let shift = max as u128 * SCALE;
    Bounds {
        lo: shift / TICKS_PER_B as u128 + log.lo,
        hi: shift.div_ceil(TICKS_PER_B as u128) + log.hi,
    }
}

fn charge(value: u128) -> Result<u64> {
    let scaled = value
        .checked_mul(LAMPORTS_PER_B)
        .ok_or(FundedError::ArithmeticOverflow)?;
    u64::try_from(scaled.div_ceil(SCALE)).map_err(|_| error!(FundedError::ArithmeticOverflow))
}

pub fn seed_reserve(outcomes: usize) -> Result<u64> {
    require!((2..=4).contains(&outcomes), FundedError::InvalidOutcomes);
    charge(potential(&[0; 4][..outcomes]).hi)
}

pub fn buy_cost(before: &[u64; 4], after: &[u64; 4], outcomes: usize) -> Result<u64> {
    require!((2..=4).contains(&outcomes), FundedError::InvalidOutcomes);
    let before = &before[..outcomes];
    let after = &after[..outcomes];
    require!(
        before
            .iter()
            .zip(after)
            .all(|(&old, &new)| old <= new && new <= MAX_EXPOSURE),
        FundedError::ExposureLimit
    );

    let delta = after[0] - before[0];
    if before
        .iter()
        .zip(after)
        .all(|(&old, &new)| new - old == delta)
    {
        return payout(delta);
    }

    let before = potential(before);
    let after = potential(after);
    let upper = charge(
        after
            .hi
            .checked_sub(before.lo)
            .ok_or(FundedError::ArithmeticOverflow)?,
    )?;
    let lower = charge(after.lo.saturating_sub(before.hi))?;
    let width = upper
        .checked_sub(lower)
        .ok_or(FundedError::PricingPrecision)?;
    require!(
        width <= MAX_ROUNDING_LAMPORTS,
        FundedError::PricingPrecision
    );
    Ok(upper)
}

pub fn payout(ticks: u64) -> Result<u64> {
    ticks
        .checked_mul(LAMPORTS_PER_TICK)
        .ok_or_else(|| error!(FundedError::ArithmeticOverflow))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Host-only reference. The on-chain module uses integer arithmetic exclusively.
    fn reference(book: &[u64]) -> f64 {
        let max = *book.iter().max().unwrap() as f64;
        let sum = book
            .iter()
            .map(|&q| ((q as f64 - max) / TICKS_PER_B as f64).exp())
            .sum::<f64>();
        max * LAMPORTS_PER_TICK as f64 + sum.ln() * LAMPORTS_PER_B as f64
    }

    #[test]
    fn reserves_and_exact_parallel_shifts() {
        assert_eq!(seed_reserve(2).unwrap(), 693_147_181);
        assert_eq!(seed_reserve(3).unwrap(), 1_098_612_289);
        assert_eq!(seed_reserve(4).unwrap(), 1_386_294_362);
        assert_eq!(
            buy_cost(&[0, 50, 100, 300], &[10, 60, 110, 310], 4).unwrap(),
            10_000
        );
        assert_eq!(buy_cost(&[0; 4], &[0; 4], 2).unwrap(), 0);
    }

    #[test]
    fn pricing_accuracy_on_weighted_and_skewed_books() {
        let cases = [
            ([0; 4], [200_000, 60_000, 120_000, 20_000], 4),
            ([0; 4], [10_000_000, 0, 0, 0], 2),
            ([47_999_999, 1, 0, 0], [48_000_001, 1, 0, 0], 3),
            ([MAX_EXPOSURE - 1, 0, 0, 0], [MAX_EXPOSURE, 0, 0, 0], 4),
            ([MAX_EXPOSURE, 0, 0, 0], [MAX_EXPOSURE, 1, 0, 0], 4),
        ];
        for (before, after, n) in cases {
            assert_price_bounds(before, after, n);
        }
    }

    #[test]
    fn quotes_enclose_high_precision_reference_prices() {
        // Reference ceilings computed with 70-digit decimal log-sum-exp.
        let cases = [
            ([0; 4], [200_000, 120_000, 50_000, 0], 4, 95_348_976),
            ([0; 4], [10_000_000, 0, 0, 0], 2, 9_306_898_219),
            ([48_000_000, 0, 0, 0], [48_000_000, 1, 0, 0], 2, 1),
            (
                [1, 2, 3, 4],
                [10_000_001, 4_000_002, 9_000_003, 4],
                4,
                8_928_809_968,
            ),
        ];
        for (before, after, n, ceiling) in cases {
            let cost = buy_cost(&before, &after, n).unwrap();
            assert!((ceiling..=ceiling + 2).contains(&cost));
        }
    }

    fn assert_price_bounds(before: [u64; 4], after: [u64; 4], n: usize) {
        let exact = reference(&after[..n]) - reference(&before[..n]);
        let quoted = buy_cost(&before, &after, n).unwrap() as f64;
        // Allow for cancellation in the host reference near a trillion lamports.
        assert!(
            quoted + 0.001 >= exact,
            "{before:?} → {after:?}: {quoted} < {exact}"
        );
        assert!(quoted <= (exact + 0.001).ceil() + 2.0);
    }

    #[test]
    fn deterministic_trades_cover_prices_and_seeded_liability() {
        let mut rng = 62_u64;
        let mut sample = || {
            rng = rng.wrapping_mul(6364136223846793005).wrapping_add(1);
            rng >> 32
        };
        for n in 2..=4 {
            for _ in 0..1_000 {
                let mut before = [0; 4];
                let mut after = [0; 4];
                let mut funded = seed_reserve(n).unwrap();
                for index in 0..n {
                    before[index] = sample() % MAX_EXPOSURE;
                    after[index] = (before[index] + sample() % 10_000_001).min(MAX_EXPOSURE);
                }
                assert_price_bounds(before, after, n);
                funded += buy_cost(&[0; 4], &before, n).unwrap();
                funded += buy_cost(&before, &after, n).unwrap();
                assert!(funded >= payout(*after.iter().max().unwrap()).unwrap());
            }
        }
    }

    #[test]
    fn rejects_overflow_and_out_of_domain_books() {
        assert!(payout(u64::MAX).is_err());
        assert!(charge(u128::MAX).is_err());
        assert!(buy_cost(&[0; 4], &[MAX_EXPOSURE + 1, 0, 0, 0], 4).is_err());
        assert!(buy_cost(&[1; 4], &[0; 4], 4).is_err());
        assert!(buy_cost(&[0; 4], &[1; 4], 5).is_err());
    }

    #[test]
    fn task2b_integer_cost_encloses_float_reference() {
        // Task 2B: over 200 random books, the charged integer cost must be at
        // least the floating-point reference cost and within rounding.
        // The 0.001 lamport epsilon absorbs host float cancellation only; it
        // does not loosen the program's MAX_ROUNDING_LAMPORTS = 2 ceiling.
        let mut rng = 0x1234_5678_9abc_def0_u64;
        let mut sample = || {
            rng = rng
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            rng >> 32
        };
        let mut checked = 0;
        for n in 2..=4 {
            for _ in 0..200 {
                let mut before = [0_u64; 4];
                let mut after = [0_u64; 4];
                for i in 0..n {
                    before[i] = sample() % MAX_EXPOSURE;
                    after[i] = (before[i] + sample() % 5_000_001).min(MAX_EXPOSURE);
                }
                let exact = reference(&after[..n]) - reference(&before[..n]);
                let charged = buy_cost(&before, &after, n).unwrap() as f64;
                assert!(
                    charged + 0.001 >= exact,
                    "{before:?} -> {after:?}: charged {charged} < float reference {exact}"
                );
                assert!(
                    charged <= (exact + 0.001).ceil() + MAX_ROUNDING_LAMPORTS as f64,
                    "{before:?} -> {after:?}: charged {charged} exceeds reference {exact} by more than rounding"
                );
                checked += 1;
            }
        }
        assert_eq!(checked, 600, "expected 200 books per outcome count");
    }

    #[test]
    fn task2c_vault_stays_solvent_over_random_sequences() {
        // Task 2C: over 100 random trade sequences, vault balance
        // (seed subsidy + collected charges) must cover the lamport payout of
        // the largest outcome's shares at every step.
        let mut rng = 0xfeed_face_cafe_beef_u64;
        let mut sample = || {
            rng = rng
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            rng >> 32
        };
        for _ in 0..100 {
            let n = 2 + (sample() % 3) as usize;
            let mut exposures = [0_u64; 4];
            let mut vault = seed_reserve(n).unwrap() as u128; // subsidy
            for _ in 0..20 {
                let mut next = exposures;
                for i in 0..n {
                    next[i] = (exposures[i] + sample() % 2_000_001).min(MAX_EXPOSURE);
                }
                let collected = buy_cost(&exposures, &next, n).unwrap() as u128;
                vault += collected;
                exposures = next;
                let largest_shares = *exposures[..n].iter().max().unwrap();
                let required = payout(largest_shares).unwrap() as u128;
                assert!(
                    vault >= required,
                    "insolvent: vault {vault} lamports < largest outcome payout {required} lamports (shares {largest_shares})"
                );
            }
        }
    }
}
