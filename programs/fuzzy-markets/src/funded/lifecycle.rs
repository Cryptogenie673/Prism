use anchor_lang::prelude::*;

use super::{
    open_liability, pricing, spendable, FundedError, FundedMarket, FundedMarketStatus,
    FundedPosition, MarketVault, MARKET_SEED, POSITION_SEED, VAULT_SEED,
};

#[derive(Accounts)]
pub struct FinalizeFundedMarket<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, market.sponsor.as_ref(), &market.nonce.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, FundedMarket>,
    #[account(seeds = [VAULT_SEED, market.key().as_ref()], bump, has_one = market)]
    pub vault: Account<'info, MarketVault>,
    pub actor: Signer<'info>,
}

#[derive(Accounts)]
pub struct ClaimFundedPosition<'info> {
    #[account(
        mut,
        seeds = [MARKET_SEED, market.sponsor.as_ref(), &market.nonce.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, FundedMarket>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump, has_one = market)]
    pub vault: Account<'info, MarketVault>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump,
        has_one = market,
        has_one = trader,
    )]
    pub position: Account<'info, FundedPosition>,
    #[account(mut)]
    pub trader: Signer<'info>,
}

#[derive(Accounts)]
pub struct WithdrawFundedExcess<'info> {
    #[account(
        seeds = [MARKET_SEED, market.sponsor.as_ref(), &market.nonce.to_le_bytes()],
        bump,
        has_one = sponsor,
    )]
    pub market: Account<'info, FundedMarket>,
    #[account(mut, seeds = [VAULT_SEED, market.key().as_ref()], bump, has_one = market)]
    pub vault: Account<'info, MarketVault>,
    #[account(mut)]
    pub sponsor: Signer<'info>,
}

pub fn resolve(
    ctx: Context<FinalizeFundedMarket>,
    winner: u8,
    evidence_hash: [u8; 32],
) -> Result<()> {
    let market = &mut ctx.accounts.market;
    require_keys_eq!(
        ctx.accounts.actor.key(),
        market.sponsor,
        FundedError::UnauthorizedMarketAuthority
    );
    require_unfinalized(market)?;
    require!(
        resolution_window_open(market, Clock::get()?.slot),
        FundedError::OutsideResolutionWindow
    );
    require!(
        (winner as usize) < market.outcomes.len(),
        FundedError::InvalidWinner
    );
    require!(
        evidence_hash != [0; 32],
        FundedError::MissingResolutionEvidence
    );
    finalize(market, &ctx.accounts.vault, Some(winner), evidence_hash)
}

pub fn cancel(ctx: Context<FinalizeFundedMarket>) -> Result<()> {
    let market = &mut ctx.accounts.market;
    require_unfinalized(market)?;
    require!(
        cancellation_allowed(market, ctx.accounts.actor.key(), Clock::get()?.slot),
        FundedError::CancellationUnavailable
    );
    finalize(market, &ctx.accounts.vault, None, [0; 32])
}

fn cancellation_allowed(market: &FundedMarket, actor: Pubkey, slot: u64) -> bool {
    // A purchase disables early cancellation. Everyone may cancel after the deadline.
    slot >= market.resolution_deadline || (actor == market.sponsor && market.sequence == 0)
}

fn resolution_window_open(market: &FundedMarket, slot: u64) -> bool {
    slot >= market.close_slot && slot < market.resolution_deadline
}

fn require_unfinalized(market: &FundedMarket) -> Result<()> {
    require!(
        market.status == FundedMarketStatus::Open,
        FundedError::MarketFinalized
    );
    Ok(())
}

fn finalize(
    market: &mut FundedMarket,
    vault: &Account<MarketVault>,
    winner: Option<u8>,
    evidence_hash: [u8; 32],
) -> Result<()> {
    require!(
        spendable(vault)? >= open_liability(market.exposures, market.total_paid)?,
        FundedError::InsufficientCollateral
    );
    let (status, remaining) = match winner {
        Some(index) => (
            FundedMarketStatus::Resolved,
            payout_for_outcome(&market.exposures, index)?,
        ),
        None => (FundedMarketStatus::Cancelled, market.total_paid),
    };
    market.status = status;
    market.winner = winner;
    market.evidence_hash = evidence_hash;
    market.remaining_liability = remaining;
    Ok(())
}

pub fn claim(ctx: Context<ClaimFundedPosition>) -> Result<()> {
    let market = &mut ctx.accounts.market;
    let position = &mut ctx.accounts.position;
    require!(!position.claimed, FundedError::PositionAlreadyClaimed);
    let amount = entitlement(market, position)?;
    let remaining = market
        .remaining_liability
        .checked_sub(amount)
        .ok_or(FundedError::InsufficientCollateral)?;
    pay(&ctx.accounts.vault, &ctx.accounts.trader, amount, remaining)?;
    position.claimed = true;
    market.remaining_liability = remaining;
    Ok(())
}

fn entitlement(market: &FundedMarket, position: &FundedPosition) -> Result<u64> {
    match market.status {
        FundedMarketStatus::Open => err!(FundedError::MarketNotFinalized),
        FundedMarketStatus::Resolved => {
            let winner = market.winner.ok_or(FundedError::InvalidWinner)?;
            payout_for_outcome(&position.exposures, winner)
        }
        FundedMarketStatus::Cancelled => Ok(position.paid_lamports),
    }
}

fn payout_for_outcome(exposures: &[u64; 4], winner: u8) -> Result<u64> {
    let ticks = exposures
        .get(winner as usize)
        .ok_or(FundedError::InvalidWinner)?;
    pricing::payout(*ticks)
}

pub fn withdraw(ctx: Context<WithdrawFundedExcess>, lamports: u64) -> Result<()> {
    let market = &ctx.accounts.market;
    require!(
        market.status != FundedMarketStatus::Open,
        FundedError::MarketNotFinalized
    );
    require!(lamports > 0, FundedError::InvalidWithdrawalAmount);
    pay(
        &ctx.accounts.vault,
        &ctx.accounts.sponsor,
        lamports,
        market.remaining_liability,
    )
}

fn pay(
    vault: &Account<MarketVault>,
    destination: &Signer,
    amount: u64,
    remaining: u64,
) -> Result<()> {
    require_keys_neq!(
        vault.key(),
        destination.key(),
        FundedError::UnauthorizedMarketAuthority
    );
    require_covered_payment(spendable(vault)?, amount, remaining)?;
    // The program owns the vault. Both writes roll back together if either fails.
    vault.sub_lamports(amount)?;
    destination.add_lamports(amount)?;
    Ok(())
}

fn require_covered_payment(available: u64, amount: u64, remaining: u64) -> Result<()> {
    let after_payment = available
        .checked_sub(amount)
        .ok_or(FundedError::InsufficientCollateral)?;
    require!(
        after_payment >= remaining,
        FundedError::InsufficientCollateral
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn funded_market() -> FundedMarket {
        FundedMarket {
            sponsor: Pubkey::new_unique(),
            nonce: 0,
            close_slot: 100,
            sequence: 0,
            exposures: [0; 4],
            question: "Test market".into(),
            outcomes: vec!["A".into(), "B".into(), "C".into(), "D".into()],
            resolution_deadline: 100 + super::super::RESOLUTION_WINDOW_SLOTS,
            status: FundedMarketStatus::Open,
            winner: None,
            evidence_hash: [0; 32],
            total_paid: 0,
            remaining_liability: 0,
        }
    }

    fn position(exposures: [u64; 4], paid_lamports: u64) -> FundedPosition {
        FundedPosition {
            market: Pubkey::new_unique(),
            trader: Pubkey::new_unique(),
            exposures,
            paid_lamports,
            claimed: false,
        }
    }

    #[test]
    fn resolution_and_expiry_do_not_overlap() {
        let market = funded_market();
        let outsider = Pubkey::new_unique();
        assert!(!resolution_window_open(&market, market.close_slot - 1));
        assert!(resolution_window_open(&market, market.close_slot));
        assert!(resolution_window_open(
            &market,
            market.resolution_deadline - 1
        ));
        assert!(!resolution_window_open(&market, market.resolution_deadline));
        assert!(!cancellation_allowed(
            &market,
            outsider,
            market.resolution_deadline - 1
        ));
        assert!(cancellation_allowed(
            &market,
            outsider,
            market.resolution_deadline
        ));
    }

    #[test]
    fn early_cancellation_requires_a_sponsor_and_an_empty_book() {
        let mut market = funded_market();
        assert!(cancellation_allowed(&market, market.sponsor, 0));
        assert!(!cancellation_allowed(&market, Pubkey::new_unique(), 0));
        market.sequence = 1;
        assert!(!cancellation_allowed(
            &market,
            market.sponsor,
            market.resolution_deadline - 1
        ));
        assert!(cancellation_allowed(
            &market,
            market.sponsor,
            market.resolution_deadline
        ));
        market.status = FundedMarketStatus::Cancelled;
        assert!(require_unfinalized(&market).is_err());
    }

    #[test]
    fn every_winner_and_refund_reconciles_the_market_liability() {
        let positions = [
            position([200_000, 120_000, 50_000, 0], 95_348_976),
            position([0, 70_000, 0, 0], 33_416_457),
            position([0, 0, 0, 10_000], 7_400_000),
            position([0; 4], 0),
        ];
        let mut market = funded_market();
        assert!(entitlement(&market, &positions[0]).is_err());
        for position in &positions {
            for (outcome, ticks) in market.exposures.iter_mut().zip(position.exposures) {
                *outcome += ticks;
            }
            market.total_paid += position.paid_lamports;
        }
        let open = open_liability(market.exposures, market.total_paid).unwrap();
        for winner in 0..4 {
            market.status = FundedMarketStatus::Resolved;
            market.winner = Some(winner);
            let expected = payout_for_outcome(&market.exposures, winner).unwrap();
            assert!(open >= expected);
            check_claim_orders(&market, &positions, expected);
        }
        market.status = FundedMarketStatus::Cancelled;
        market.winner = None;
        assert!(open >= market.total_paid);
        check_claim_orders(&market, &positions, market.total_paid);
    }

    fn check_claim_orders(market: &FundedMarket, positions: &[FundedPosition; 4], expected: u64) {
        for order in [[0, 1, 2, 3], [3, 2, 1, 0], [1, 3, 0, 2]] {
            let mut available = expected;
            let mut remaining = expected;
            for i in order {
                let amount = entitlement(market, &positions[i]).unwrap();
                remaining = remaining.checked_sub(amount).unwrap();
                assert!(require_covered_payment(available, amount, remaining).is_ok());
                available -= amount;
            }
            assert_eq!((available, remaining), (0, 0));
        }
    }

    #[test]
    fn randomized_books_cover_every_winner_and_refund_through_exposure_cap() {
        let mut state = 42_u64;
        let mut next = || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            state >> 32
        };
        for outcomes in 2..=4 {
            for _ in 0..12 {
                let mut market = funded_market();
                market.outcomes.truncate(outcomes);
                let mut traders = std::array::from_fn(|_| position([0; 4], 0));
                let mut spendable = pricing::seed_reserve(outcomes).unwrap();
                for trade in 0..144 {
                    let chosen = next() as usize % outcomes;
                    let trader = &mut traders[next() as usize % 4];
                    let before = market.exposures;
                    for (index, q) in market.exposures.iter_mut().enumerate().take(outcomes) {
                        let delta = match trade {
                            0..=105 if index == 0 => 10_000_000,
                            0..=105 => 0,
                            _ if index == chosen => 1,
                            _ => next() % 10_000_001,
                        };
                        let accepted = delta.min(pricing::MAX_EXPOSURE - *q);
                        *q += accepted;
                        trader.exposures[index] += accepted;
                    }
                    let paid = pricing::buy_cost(&before, &market.exposures, outcomes).unwrap();
                    trader.paid_lamports += paid;
                    market.total_paid += paid;
                    spendable += paid;
                    assert!(
                        spendable >= open_liability(market.exposures, market.total_paid).unwrap()
                    );
                }
                assert_eq!(market.exposures[0], pricing::MAX_EXPOSURE);
                market.status = FundedMarketStatus::Resolved;
                for winner in 0..outcomes as u8 {
                    market.winner = Some(winner);
                    let liability = payout_for_outcome(&market.exposures, winner).unwrap();
                    require_covered_payment(spendable, spendable - liability, liability).unwrap();
                    check_claim_orders(&market, &traders, liability);
                }
                market.status = FundedMarketStatus::Cancelled;
                market.winner = None;
                check_claim_orders(&market, &traders, market.total_paid);
            }
        }
    }

    #[test]
    fn rejects_debits_that_would_overdraw_or_breach_reserves() {
        assert!(require_covered_payment(100, 60, 40).is_ok());
        assert!(require_covered_payment(100, 60, 41).is_err());
        assert!(require_covered_payment(100, 101, 0).is_err());
        assert!(require_covered_payment(0, 0, 1).is_err());
        assert!(require_covered_payment(u64::MAX, u64::MAX, 1).is_err());
        assert!(open_liability([u64::MAX, 0, 0, 0], 0).is_err());
        assert_eq!(open_liability([1, 0, 0, 0], 2000).unwrap(), 2000);
        assert!(payout_for_outcome(&[0; 4], 4).is_err());
    }
}
