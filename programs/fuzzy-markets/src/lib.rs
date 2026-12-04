use anchor_lang::prelude::*;

pub mod funded;
use funded::*;

declare_id!("DbwKD8vtJVK1U6B4SSx6SP3tDWgVf2WBpQR7MMMA6FUo");

#[program]
pub mod fuzzy_markets {
    use super::*;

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
        expires_at_slot: u64,
    ) -> Result<()> {
        funded::buy(ctx, selection, max_cost_lamports, expires_at_slot)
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
    #[msg("The market sponsor cannot trade in their own market")]
    SponsorCannotTrade,
}
