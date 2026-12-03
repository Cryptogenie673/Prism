use anchor_lang::prelude::*;

pub mod funded;
use funded::*;

declare_id!("83xZCXAXJKtXsXgqDu3cfFxBnNr9tg1SGJDfCHFsftkq");

#[program]
pub mod fuzzy_markets {
    use super::*;

    pub fn create_market(
        ctx: Context<CreateMarket>,
        question: String,
        outcomes: Vec<String>,
    ) -> Result<()> {
        require!(
            !question.is_empty() && question.len() <= 200,
            MarketError::InvalidQuestion
        );

        require!(
            outcomes.len() >= 2 && outcomes.len() <= 4,
            MarketError::InvalidOutcomes
        );

        for outcome in &outcomes {
            require!(
                !outcome.is_empty() && outcome.len() <= 32,
                MarketError::InvalidOutcomes
            );
        }

        let market = &mut ctx.accounts.market;

        market.authority = ctx.accounts.authority.key();
        market.question = question;
        market.outcomes = outcomes;
        market.shares = [0; 4];
        market.resolved = false;
        market.winner = None;

        Ok(())
    }

    pub fn record_prediction(
        ctx: Context<RecordPrediction>,
        weights: [u16; 4],
        quantity: u64,
    ) -> Result<()> {
        let market = &ctx.accounts.market;

        require!(!market.resolved, MarketError::MarketClosed);

        require!(
            quantity > 0 && quantity <= 1000,
            MarketError::InvalidQuantity
        );

        require!(weights.iter().any(|&w| w > 0), MarketError::InvalidWeights);

        for (i, weight) in weights.iter().enumerate() {
            require!(*weight <= 10000, MarketError::InvalidWeights);

            if i >= market.outcomes.len() {
                require!(*weight == 0, MarketError::InvalidWeights);
            }
        }

        let position = &mut ctx.accounts.position;

        position.owner = ctx.accounts.trader.key();
        position.market = market.key();
        position.weights = weights;
        position.quantity = quantity;

        msg!("Weighted prediction recorded");

        Ok(())
    }

    pub fn resolve_market(ctx: Context<ResolveMarket>, winner: u8) -> Result<()> {
        let market = &mut ctx.accounts.market;

        require!(!market.resolved, MarketError::MarketClosed);

        require!(
            (winner as usize) < market.outcomes.len(),
            MarketError::InvalidWinner
        );

        market.resolved = true;
        market.winner = Some(winner);

        msg!("Market resolved");

        Ok(())
    }

    pub fn create_funded_market(
        ctx: Context<CreateFundedMarket>,
        args: CreateFundedMarketArgs,
    ) -> Result<()> {
        funded::create(ctx, args)
    }

    pub fn open_funded_position(ctx: Context<OpenFundedPosition>) -> Result<()> {
        funded::open(ctx)
    }

    pub fn quote_funded_buy(
        ctx: Context<QuoteFundedBuy>,
        selection: FundedSelection,
    ) -> Result<FundedQuote> {
        funded::quote(ctx, selection)
    }

    pub fn buy_funded_position(
        ctx: Context<BuyFundedPosition>,
        selection: FundedSelection,
        max_cost_lamports: u64,
        expected_sequence: u64,
        expires_at_slot: u64,
    ) -> Result<()> {
        funded::buy(
            ctx,
            selection,
            max_cost_lamports,
            expected_sequence,
            expires_at_slot,
        )
    }

    pub fn resolve_funded_market(
        ctx: Context<FinalizeFundedMarket>,
        winner: u8,
        evidence_hash: [u8; 32],
    ) -> Result<()> {
        funded::lifecycle::resolve(ctx, winner, evidence_hash)
    }

    pub fn cancel_funded_market(ctx: Context<FinalizeFundedMarket>) -> Result<()> {
        funded::lifecycle::cancel(ctx)
    }

    pub fn claim_funded_position(ctx: Context<ClaimFundedPosition>) -> Result<()> {
        funded::lifecycle::claim(ctx)
    }

    pub fn withdraw_funded_excess(ctx: Context<WithdrawFundedExcess>, lamports: u64) -> Result<()> {
        funded::lifecycle::withdraw(ctx, lamports)
    }
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + 32 + 204 + 148 + 32 + 1 + 2
    )]
    pub market: Account<'info, Market>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordPrediction<'info> {
    pub market: Account<'info, Market>,

    #[account(
        init,
        payer = trader,
        space = 8 + 32 + 32 + 8 + 8
    )]
    pub position: Account<'info, Position>,

    #[account(mut)]
    pub trader: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ResolveMarket<'info> {
    #[account(
        mut,
        has_one = authority
    )]
    pub market: Account<'info, Market>,

    pub authority: Signer<'info>,
}

#[account]
pub struct Market {
    pub authority: Pubkey,
    pub question: String,
    pub outcomes: Vec<String>,
    pub shares: [u64; 4],
    pub resolved: bool,
    pub winner: Option<u8>,
}

#[account]
pub struct Position {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub weights: [u16; 4],
    pub quantity: u64,
}

#[error_code]
pub enum MarketError {
    #[msg("Invalid market question")]
    InvalidQuestion,

    #[msg("Invalid market outcomes")]
    InvalidOutcomes,

    #[msg("Market is already closed")]
    MarketClosed,

    #[msg("Invalid prediction quantity")]
    InvalidQuantity,

    #[msg("Invalid prediction weights")]
    InvalidWeights,

    #[msg("Invalid winning outcome")]
    InvalidWinner,

    #[msg("Market exposure limit exceeded")]
    ExposureLimit = 100,
    #[msg("Funded market arithmetic overflow")]
    ArithmeticOverflow,
    #[msg("LMSR charge could not be bounded to the required precision")]
    PricingPrecision,
    #[msg("Vault does not cover required collateral")]
    InsufficientCollateral,
    #[msg("Quote expiry is invalid or has passed")]
    InvalidQuoteExpiry,
    #[msg("Market has changed since this quote")]
    StaleQuote,
    #[msg("Purchase price exceeds the maximum cost")]
    SlippageExceeded,

    #[msg("Funded market has already been finalized")]
    MarketFinalized,
    #[msg("Funded market has not been finalized")]
    MarketNotFinalized,
    #[msg("Only the market sponsor can perform this action")]
    UnauthorizedMarketAuthority,
    #[msg("The market can only be resolved between close and the resolution deadline")]
    OutsideResolutionWindow,
    #[msg("A non-empty market can only be cancelled after its resolution deadline")]
    CancellationUnavailable,
    #[msg("Resolution evidence hash must be nonzero")]
    MissingResolutionEvidence,
    #[msg("This position has already been claimed")]
    PositionAlreadyClaimed,
    #[msg("Withdrawal amount must be positive")]
    InvalidWithdrawalAmount,
    #[msg("Funded trading duration exceeds the maximum of 7776000 slots")]
    TradingWindowTooLong,
}
