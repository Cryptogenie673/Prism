use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};

use crate::MarketError as FundedError;

mod pricing;

const MARKET_SEED: &[u8] = b"funded-market";
const VAULT_SEED: &[u8] = b"funded-vault";
const POSITION_SEED: &[u8] = b"funded-position";
const MAX_QUANTITY: u64 = 1_000;
const QUOTE_TTL_SLOTS: u64 = 150;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateFundedMarketArgs {
    pub nonce: u64,
    pub question: String,
    pub outcomes: Vec<String>,
    pub close_slot: u64,
    pub seed_lamports: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct FundedSelection {
    pub weights: [u16; 4],
    pub quantity: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct FundedQuote {
    pub cost_lamports: u64,
    pub sequence: u64,
    pub expires_at_slot: u64,
}

#[account]
#[derive(InitSpace)]
pub struct FundedMarket {
    pub sponsor: Pubkey,
    pub nonce: u64,
    pub close_slot: u64,
    pub sequence: u64,
    pub exposures: [u64; 4],
    #[max_len(200)]
    pub question: String,
    #[max_len(4, 32)]
    pub outcomes: Vec<String>,
}

#[account]
#[derive(InitSpace)]
pub struct MarketVault {
    pub market: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct FundedPosition {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub exposures: [u64; 4],
}

#[derive(Accounts)]
#[instruction(args: CreateFundedMarketArgs)]
pub struct CreateFundedMarket<'info> {
    #[account(
        init,
        payer = sponsor,
        space = 8 + FundedMarket::INIT_SPACE,
        seeds = [MARKET_SEED, sponsor.key().as_ref(), &args.nonce.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, FundedMarket>,
    #[account(
        init,
        payer = sponsor,
        space = 8 + MarketVault::INIT_SPACE,
        seeds = [VAULT_SEED, market.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, MarketVault>,
    #[account(mut)]
    pub sponsor: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OpenFundedPosition<'info> {
    #[account(
        seeds = [MARKET_SEED, market.sponsor.as_ref(), &market.nonce.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, FundedMarket>,
    #[account(
        init,
        payer = trader,
        space = 8 + FundedPosition::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), trader.key().as_ref()],
        bump,
    )]
    pub position: Account<'info, FundedPosition>,
    #[account(mut)]
    pub trader: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct QuoteFundedBuy<'info> {
    #[account(
        seeds = [MARKET_SEED, market.sponsor.as_ref(), &market.nonce.to_le_bytes()],
        bump,
    )]
    pub market: Account<'info, FundedMarket>,
}

#[derive(Accounts)]
pub struct BuyFundedPosition<'info> {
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
    pub system_program: Program<'info, System>,
}

pub fn create(ctx: Context<CreateFundedMarket>, args: CreateFundedMarketArgs) -> Result<()> {
    require!(
        !args.question.trim().is_empty() && args.question.len() <= 200,
        FundedError::InvalidQuestion
    );
    let minimum_seed = pricing::seed_reserve(args.outcomes.len())?;
    for (index, outcome) in args.outcomes.iter().enumerate() {
        require!(
            !outcome.trim().is_empty()
                && outcome.len() <= 32
                && args.outcomes[..index]
                    .iter()
                    .all(|previous| previous.trim() != outcome.trim()),
            FundedError::InvalidOutcomes
        );
    }
    require!(
        Clock::get()?.slot < args.close_slot,
        FundedError::MarketClosed
    );
    require!(
        args.seed_lamports >= minimum_seed,
        FundedError::InsufficientCollateral
    );

    transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            Transfer {
                from: ctx.accounts.sponsor.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        ),
        args.seed_lamports,
    )?;
    require!(
        spendable(&ctx.accounts.vault)? >= minimum_seed,
        FundedError::InsufficientCollateral
    );

    ctx.accounts.market.set_inner(FundedMarket {
        sponsor: ctx.accounts.sponsor.key(),
        nonce: args.nonce,
        close_slot: args.close_slot,
        sequence: 0,
        exposures: [0; 4],
        question: args.question,
        outcomes: args.outcomes,
    });
    ctx.accounts.vault.market = ctx.accounts.market.key();
    Ok(())
}

pub fn open(ctx: Context<OpenFundedPosition>) -> Result<()> {
    require!(
        Clock::get()?.slot < ctx.accounts.market.close_slot,
        FundedError::MarketClosed
    );
    ctx.accounts.position.set_inner(FundedPosition {
        market: ctx.accounts.market.key(),
        trader: ctx.accounts.trader.key(),
        exposures: [0; 4],
    });
    Ok(())
}

pub fn quote(ctx: Context<QuoteFundedBuy>, selection: FundedSelection) -> Result<FundedQuote> {
    let market = &ctx.accounts.market;
    let slot = Clock::get()?.slot;
    require!(slot < market.close_slot, FundedError::MarketClosed);
    let (_, _, cost_lamports) = price(market, &selection)?;
    Ok(FundedQuote {
        cost_lamports,
        sequence: market.sequence,
        expires_at_slot: slot
            .saturating_add(QUOTE_TTL_SLOTS)
            .min(market.close_slot - 1),
    })
}

pub fn buy(
    ctx: Context<BuyFundedPosition>,
    selection: FundedSelection,
    max_cost_lamports: u64,
    expected_sequence: u64,
    expires_at_slot: u64,
) -> Result<()> {
    let market = &mut ctx.accounts.market;
    let position = &mut ctx.accounts.position;
    let slot = Clock::get()?.slot;
    require!(slot < market.close_slot, FundedError::MarketClosed);
    require!(
        slot <= expires_at_slot
            && expires_at_slot <= slot.saturating_add(QUOTE_TTL_SLOTS)
            && expires_at_slot < market.close_slot,
        FundedError::InvalidQuoteExpiry
    );
    require_eq!(market.sequence, expected_sequence, FundedError::StaleQuote);
    let (deltas, market_next, cost) = price(market, &selection)?;
    require!(cost <= max_cost_lamports, FundedError::SlippageExceeded);

    let position_next = add_exposures(position.exposures, deltas)?;
    let sequence_next = market
        .sequence
        .checked_add(1)
        .ok_or(FundedError::ArithmeticOverflow)?;
    let available = spendable(&ctx.accounts.vault)?;
    let after_payment = available
        .checked_add(cost)
        .ok_or(FundedError::ArithmeticOverflow)?;
    let required_after_payment = liability(market_next)?;
    require!(
        available >= liability(market.exposures)? && after_payment >= required_after_payment,
        FundedError::InsufficientCollateral
    );

    transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            Transfer {
                from: ctx.accounts.trader.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        ),
        cost,
    )?;
    require!(
        spendable(&ctx.accounts.vault)? >= required_after_payment,
        FundedError::InsufficientCollateral
    );
    market.exposures = market_next;
    market.sequence = sequence_next;
    position.exposures = position_next;
    Ok(())
}

fn price(market: &FundedMarket, selection: &FundedSelection) -> Result<([u64; 4], [u64; 4], u64)> {
    let deltas = exposure_deltas(selection, market.outcomes.len())?;
    let next = add_exposures(market.exposures, deltas)?;
    Ok((
        deltas,
        next,
        pricing::buy_cost(&market.exposures, &next, market.outcomes.len())?,
    ))
}

fn exposure_deltas(selection: &FundedSelection, outcomes: usize) -> Result<[u64; 4]> {
    require!((2..=4).contains(&outcomes), FundedError::InvalidOutcomes);
    require!(
        (1..=MAX_QUANTITY).contains(&selection.quantity),
        FundedError::InvalidQuantity
    );
    require!(
        selection.weights.iter().any(|&weight| weight > 0)
            && selection.weights.iter().enumerate().all(|(i, &weight)| {
                u64::from(weight) <= pricing::TICKS_PER_SHARE && (i < outcomes || weight == 0)
            }),
        FundedError::InvalidWeights
    );
    // Both operands have been bounded, so each product is at most 10,000,000.
    Ok(selection
        .weights
        .map(|weight| u64::from(weight) * selection.quantity))
}

fn add_exposures(exposures: [u64; 4], deltas: [u64; 4]) -> Result<[u64; 4]> {
    let mut next = exposures;
    for (total, delta) in next.iter_mut().zip(deltas) {
        *total = total
            .checked_add(delta)
            .ok_or(FundedError::ArithmeticOverflow)?;
        require!(*total <= pricing::MAX_EXPOSURE, FundedError::ExposureLimit);
    }
    Ok(next)
}

fn liability(exposures: [u64; 4]) -> Result<u64> {
    pricing::payout(exposures.into_iter().max().unwrap_or(0))
}

fn spendable(vault: &Account<MarketVault>) -> Result<u64> {
    let account = vault.to_account_info();
    let reserve = Rent::get()?.minimum_balance(account.data_len());
    account
        .lamports()
        .checked_sub(reserve)
        .ok_or_else(|| error!(FundedError::InsufficientCollateral))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weights_are_independent_and_inactive_outcomes_must_be_zero() {
        let selection = FundedSelection {
            weights: [10_000, 6_000, 2_500, 0],
            quantity: 20,
        };
        assert_eq!(
            exposure_deltas(&selection, 3).unwrap(),
            [200_000, 120_000, 50_000, 0]
        );
        assert!(exposure_deltas(&selection, 2).is_err());
        for weights in [[0; 4], [10_001, 0, 0, 0], [0, 0, 0, 1]] {
            assert!(exposure_deltas(
                &FundedSelection {
                    weights,
                    quantity: 1
                },
                3
            )
            .is_err());
        }
        for quantity in [0, 1_001, u64::MAX] {
            assert!(exposure_deltas(
                &FundedSelection {
                    weights: [1; 4],
                    quantity
                },
                4
            )
            .is_err());
        }
    }

    #[test]
    fn exposure_additions_detect_overflow_and_caps() {
        let error = add_exposures([u64::MAX, 0, 0, 0], [1, 0, 0, 0]).unwrap_err();
        assert!(error.to_string().contains("ArithmeticOverflow"));
        let error = add_exposures([pricing::MAX_EXPOSURE; 4], [1, 0, 0, 0]).unwrap_err();
        assert!(error.to_string().contains("ExposureLimit"));
    }
}
