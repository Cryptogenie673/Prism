import { Buffer } from 'buffer';
import {
  Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction,
  type AccountInfo, type BlockhashWithExpiryBlockHeight
} from '@solana/web3.js';
import bs58 from 'bs58';
import { accountDiscriminator, decodeAccount, decodeQuote, encodeInstruction, idl } from './idl.ts';
import { devnetConfig, findFundedBudgetQuote, formatSol, localConfig, maxFundedQuantity, spendableRpcLamports, trimTrailingZeros,
  type LocalConfig, type MarketState, type PositionState } from './model.ts';

const program = new PublicKey(idl.address);
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const confirmed = 'confirmed';
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export const marketSpace = 507;
export const positionSpace = 113;
export const vaultSpace = 40;

export interface Market extends MarketState {
  address: PublicKey; question: string; outcomes: string[]; exposures: bigint[];
  evidence: string; remaining: bigint; totalPaid: bigint;
}
export interface Position extends PositionState { address: PublicKey; market: PublicKey }
export interface Selection { weights: number[]; quantity: bigint }
export interface BuyQuote { cost: bigint; sequence: bigint; expires: bigint }
export interface Pending extends BlockhashWithExpiryBlockHeight { signature: string }
export interface Prepared { transaction: Transaction; validity: BlockhashWithExpiryBlockHeight; fee: bigint; required: bigint }


function address(prefix: string, ...seeds: Buffer[]) {
  return PublicKey.findProgramAddressSync([Buffer.from(prefix), ...seeds], program)[0];
}
export function marketAddress(sponsor: PublicKey, nonce: bigint) {
  const bytes = Buffer.alloc(8);
  new DataView(bytes.buffer, bytes.byteOffset, 8).setBigUint64(0, nonce, true);
  return address('funded-market', sponsor.toBuffer(), bytes);
}
export function vaultAddress(market: PublicKey) { return address('funded-vault', market.toBuffer()); }
export function positionAddress(market: PublicKey, trader: PublicKey) {
  return address('funded-position', market.toBuffer(), trader.toBuffer());
}
function instruction(name: string, keys: Record<string, PublicKey>, data: object = {}) {
  const definition = idl.instructions.find(item => item.name === name);
  if (!definition) throw new Error('Missing instruction in the funded IDL.');
  return new TransactionInstruction({
    programId: program, data: encodeInstruction(name, data),
    keys: definition.accounts.map(account => {
      if (!keys[account.name]) throw new Error('Missing funded instruction account.');
      return { pubkey: keys[account.name], isWritable: Boolean(account.writable), isSigner: Boolean(account.signer) };
    })
  });
}

function decodeMarket(key: PublicKey, account: AccountInfo<Buffer>): Market {
  const raw = decodeAccount<{
    sponsor: PublicKey; nonce: bigint; close_slot: bigint; sequence: bigint; question: string; outcomes: string[];
    exposures: bigint[]; status: string; winner: number | null; evidence_hash: number[];
    resolution_deadline: bigint; total_paid: bigint; remaining_liability: bigint;
  }>('FundedMarket', account.data);
  const status = raw.status.toLowerCase();
  if (!account.owner.equals(program) || account.data.length !== marketSpace ||
    !marketAddress(raw.sponsor, raw.nonce).equals(key) ||
    (status !== 'open' && status !== 'resolved' && status !== 'cancelled') ||
    raw.outcomes.length < 2 || raw.outcomes.length > 4 ||
    (status === 'resolved' && (raw.winner == null || raw.winner >= raw.outcomes.length))) {
    throw new Error('Incompatible funded market account.');
  }
  return {
    address: key, sponsor: raw.sponsor.toBase58(), status, question: raw.question, outcomes: raw.outcomes,
    exposures: raw.exposures, sequence: raw.sequence, closeSlot: raw.close_slot,
    deadline: raw.resolution_deadline, winner: raw.winner, evidence: Buffer.from(raw.evidence_hash).toString('hex'),
    totalPaid: raw.total_paid, remaining: raw.remaining_liability
  };
}
function decodePosition(key: PublicKey, account: AccountInfo<Buffer>, wallet: PublicKey): Position {
  const raw = decodeAccount<{
    market: PublicKey; trader: PublicKey; exposures: bigint[]; claimed: boolean; paid_lamports: bigint
  }>('FundedPosition', account.data);
  if (!account.owner.equals(program) || account.data.length !== positionSpace || !raw.trader.equals(wallet) ||
    !positionAddress(raw.market, wallet).equals(key)) throw new Error('Incompatible funded position account.');
  return { address: key, market: raw.market, exposures: raw.exposures, claimed: raw.claimed, paid: raw.paid_lamports };
}

export function transactionError(error: unknown): string {
  const value = error as { message?: string; logs?: string[]; code?: number } | null;
  const detail = [value?.message, ...value?.logs ?? []].filter(Boolean).join(' ');
  const numeric = detail.match(/custom program error: (0x[\da-f]+|\d+)/i);
  const programError = idl.errors?.find(item => item.name === detail || detail.includes('Error Code: ' + item.name) ||
    (numeric && Number(numeric[1]) === item.code));
  if (programError?.name === 'StaleQuote') return 'Another trade changed the market. Refresh and get a new quote.';
  if (programError?.name === 'InvalidQuoteExpiry') return 'Your quote expired. Get a new quote before buying.';
  if (programError?.name === 'SlippageExceeded') return 'The price exceeds your maximum. Review a fresh quote.';
  if (programError) return programError.msg ?? programError.name;
  if (value?.code === 4001 || /reject|declin|cancelled by user/i.test(detail)) return 'The wallet rejected the transaction. Nothing was sent.';
  if (/insufficient (funds|lamports)|credit/i.test(detail)) return 'Insufficient local SOL for the purchase, rent, or transaction fee.';
  if (error instanceof Error && !/fetch|network|rpc|failed to get/i.test(error.message)) return error.message;
  return 'The local RPC could not complete the request. Check the validator and retry.';
}

export class FundedClient {
  readonly connection: Connection;
  readonly config: LocalConfig;
  constructor(config: LocalConfig) {
    const valid = config.network === 'devnet'
      ? devnetConfig(config.endpoint, config.genesis, config.programSha256, config.upgradeAuthority)
      : localConfig(globalThis.location?.hostname ?? '127.0.0.1', config.endpoint, config.genesis, config.programSha256);
    if (!valid) throw new Error('Funded transactions require a pinned loopback validator or a fully pinned devnet configuration.');
    this.config = config;
    this.connection = new Connection(config.endpoint, {
      commitment: confirmed,
      disableRetryOnRateLimit: true,
      fetchMiddleware: (url, init, fetch) => {
        const deadline = AbortSignal.timeout(12_000);
        const signal = init?.signal == null ? deadline : AbortSignal.any([init.signal, deadline]);
        fetch(url, { ...init, redirect: 'error', signal });
      }
    });
  }
  async verify() {
    if (await this.connection.getGenesisHash() !== this.config.genesis) throw new Error('The validator genesis hash does not match the pinned configuration.');
    const executable = await this.connection.getAccountInfo(program);
    const [programDataAddress] = PublicKey.findProgramAddressSync([program.toBuffer()], loader);
    if (!executable?.executable || !executable.owner.equals(loader) || executable.data.length !== 36 ||
      executable.data.readUInt32LE(0) !== 2 || !new PublicKey(executable.data.subarray(4)).equals(programDataAddress)) {
      throw new Error('The configured validator has no compatible genesis-loaded funded program.');
    }
    const data = await this.connection.getAccountInfo(programDataAddress);
    if (!data || data.executable || !data.owner.equals(loader) || data.data.length <= 45 || data.data.readUInt32LE(0) !== 3) {
      throw new Error('The configured validator has no compatible funded program data.');
    }
    const devnet = this.config.network === 'devnet';
    if (devnet) {
      // A devnet program stays upgradeable so bugs can be fixed. Its upgrade authority is pinned instead of immutability.
      const authority = data.data[12] === 1 ? new PublicKey(data.data.subarray(13, 45)) : null;
      if (!authority || !authority.equals(new PublicKey(this.config.upgradeAuthority ?? ''))) {
        throw new Error('The devnet program upgrade authority does not match the pinned configuration.');
      }
    } else if (data.data.readBigUInt64LE(4) !== 0n || data.data[12] > 1 || data.data.subarray(13, 45).some(byte => byte !== 0)) {
      // Agave loads a genesis program with slot zero and the zero pubkey as authority.
      throw new Error('The local funded binary is not an immutable genesis program.');
    }
    const bytes = new Uint8Array(data.data.subarray(45));
    const hashed = devnet ? new Uint8Array(trimTrailingZeros(bytes)) : bytes;
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', hashed)).toString('hex');
    if (digest !== this.config.programSha256) throw new Error('The validator program does not match the reviewed SBF binary.');
  }
  async snapshot(wallet?: PublicKey) {
    const [markets, positions, slot, balance] = await Promise.all([
      this.connection.getProgramAccounts(program, { filters: [{ dataSize: marketSpace }, { memcmp: { offset: 0, bytes: bs58.encode(accountDiscriminator('FundedMarket')) } }] }),
      wallet ? this.connection.getProgramAccounts(program, {
        filters: [{ dataSize: positionSpace }, { memcmp: { offset: 0, bytes: bs58.encode(accountDiscriminator('FundedPosition')) } },
          { memcmp: { offset: 40, bytes: wallet.toBase58() } }]
      }) : [],
      this.connection.getSlot(confirmed),
      wallet ? this.connection.getBalance(wallet) : null
    ]);
    return {
      markets: markets.map(({ pubkey, account }) => decodeMarket(pubkey, account)),
      positions: wallet ? positions.map(({ pubkey, account }) => decodePosition(pubkey, account, wallet)) : [],
      slot: BigInt(slot), balance: balance === null ? null : spendableRpcLamports(balance),
      balanceIsLowerBound: balance !== null && !Number.isSafeInteger(balance)
    };
  }
  rent(space: number) { return this.connection.getMinimumBalanceForRentExemption(space).then(BigInt); }
  async market(address: PublicKey): Promise<Market | null> {
    const account = await this.connection.getAccountInfo(address);
    return account ? decodeMarket(address, account) : null;
  }
  async excess(market: Market) {
    const [account, rent] = await Promise.all([this.connection.getAccountInfo(vaultAddress(market.address)), this.rent(vaultSpace)]);
    if (!account || !account.owner.equals(program) || account.data.length !== vaultSpace ||
      !decodeAccount<{ market: PublicKey }>('MarketVault', account.data).market.equals(market.address)) {
      throw new Error('The market vault is unavailable or incompatible.');
    }
    const free = spendableRpcLamports(account.lamports) - rent - market.remaining;
    return free > 0n ? free : 0n;
  }
  create(wallet: PublicKey, nonce: bigint, question: string, outcomes: string[], closeSlot: bigint, seed: bigint) {
    const market = marketAddress(wallet, nonce);
    return instruction('create_funded_market', { market, vault: vaultAddress(market), sponsor: wallet,
      system_program: SystemProgram.programId }, {
      args: { nonce, question, outcomes, close_slot: closeSlot, seed_lamports: seed }
    });
  }
  async quoteBudget(market: Market, trader: PublicKey, weights: number[], budget: bigint, signal: AbortSignal) {
    const limit = maxFundedQuantity(market.exposures, weights);
    if (limit < 1n) throw new Error('The selected outcomes have reached their exposure limit.');
    const { blockhash } = await this.connection.getLatestBlockhash(confirmed);
    const result = await findFundedBudgetQuote(budget, limit, market.sequence, quantity =>
      this.quote(market, trader, { weights, quantity }, blockhash), signal);
    if (!result) throw new Error('This amount cannot buy one whole share. Increase your spending amount.');
    return { quote: result.quote, selection: { weights, quantity: result.quantity } };
  }

  async quote(market: Pick<Market, 'address'>, trader: PublicKey, selection: Selection, blockhash: string): Promise<BuyQuote> {
    const ix = instruction('quote_funded_buy', { market: market.address }, { selection });
    const transaction = new Transaction({ feePayer: trader, recentBlockhash: blockhash }).add(ix);
    const result = await this.connection.simulateTransaction(new VersionedTransaction(transaction.compileMessage()), {
      sigVerify: false, replaceRecentBlockhash: true, commitment: confirmed
    });
    if (result.value.err) {
      if (result.value.logs?.length) throw new Error(transactionError({ logs: result.value.logs }));
      throw new Error('The RPC returned a failed quote simulation. Check the market and trader, then request a new quote.');
    }
    const resultData = result.value.returnData;
    if (resultData?.programId !== program.toBase58() || resultData.data[1] !== 'base64') throw new Error('The program did not return a compatible quote.');
    const { cost_lamports, sequence, expires_at_slot } = decodeQuote<{
      cost_lamports: bigint; sequence: bigint; expires_at_slot: bigint
    }>(Buffer.from(resultData.data[0], 'base64'));
    return { cost: cost_lamports, sequence: sequence, expires: expires_at_slot };
  }
  async buy(market: Market, trader: PublicKey, selection: Selection, quote: BuyQuote, cap: bigint) {
    const position = positionAddress(market.address, trader);
    const stored = await this.connection.getAccountInfo(position);
    const ixs = [];
    if (!stored) ixs.push(instruction('open_funded_position', {
      market: market.address, position, trader, system_program: SystemProgram.programId
    }));
    else decodePosition(position, stored, trader);
    ixs.push(instruction('buy_funded_position', {
      market: market.address, vault: vaultAddress(market.address), position, trader, system_program: SystemProgram.programId
    }, {
      selection, max_cost_lamports: cap, expires_at_slot: quote.expires
    }));
    return { ixs, rent: stored ? 0n : await this.rent(positionSpace) };
  }
  lifecycle(name: 'resolve_funded_market' | 'cancel_funded_market' | 'claim_funded_position' | 'withdraw_funded_excess',
    market: Market, wallet: PublicKey, data: object = {}) {
    return instruction(name, { market: market.address, vault: vaultAddress(market.address),
      actor: wallet, sponsor: wallet, trader: wallet, position: positionAddress(market.address, wallet) }, data);
  }
  withdraw(market: Market, wallet: PublicKey, amount: bigint) {
    return this.lifecycle('withdraw_funded_excess', market, wallet, { lamports: amount });
  }
  async prepare(wallet: PublicKey, instructions: TransactionInstruction[], maximumDebit = 0n): Promise<Prepared> {
    const validity = await this.connection.getLatestBlockhash(confirmed);
    const transaction = new Transaction({ feePayer: wallet, ...validity }).add(...instructions);
    const { value } = await this.connection.getFeeForMessage(transaction.compileMessage(), confirmed);
    if (value === null) throw new Error('Could not estimate the transaction fee. Retry with a fresh blockhash.');
    const fee = BigInt(value);
    return { transaction, validity, fee, required: fee + maximumDebit };
  }
  async submit(prepared: Prepared, wallet: PublicKey, sign: (tx: Transaction) => Promise<Transaction>,
    onPending: (pending: Pending | null) => void, signal: AbortSignal) {
    signal.throwIfAborted();
    await this.verify();
    const balance = spendableRpcLamports(await this.connection.getBalance(wallet));
    if (balance < prepared.required) throw new Error('Insufficient local SOL. This transaction may require ' + formatSol(prepared.required) + '.');
    const message = prepared.transaction.serializeMessage();
    signal.throwIfAborted();
    const signed = await sign(prepared.transaction);
    signal.throwIfAborted();
    if (!message.equals(signed.serializeMessage()) || !signed.signature || !signed.verifySignatures()) {
      throw new Error('The wallet returned an invalid or modified transaction.');
    }
    await this.verify();
    signal.throwIfAborted();
    const pending = { ...prepared.validity, signature: bs58.encode(signed.signature) };
    onPending(pending);
    try {
      await this.connection.sendRawTransaction(signed.serialize(), { preflightCommitment: confirmed });
    } catch (error) {
      // RPC preflight logs prove a program rejection. A transport failure cannot establish that it was never sent.
      const logs = (error as { logs?: string[] } | null)?.logs;
      if (logs?.length) { onPending(null); throw error; }
    }
    return pending;
  }
  async check(pending: Pending): Promise<'confirmed' | 'pending' | 'expired'> {
    const read = async () => (await this.connection.getSignatureStatuses([pending.signature], { searchTransactionHistory: true })).value[0];
    const status = await read();
    const evaluate = (value: typeof status) => {
      if (value?.confirmationStatus !== 'confirmed' && value?.confirmationStatus !== 'finalized') return null;
      if (value.err) throw new Error('The submitted transaction failed on-chain. Refresh the market before retrying.');
      return 'confirmed' as const;
    };
    const settled = evaluate(status);
    if (settled) return settled;
    if (await this.connection.getBlockHeight('finalized') <= pending.lastValidBlockHeight) return 'pending';
    const final = await read();
    return evaluate(final) ?? (final ? 'pending' : 'expired');
  }
  async wait(pending: Pending, signal: AbortSignal) {
    for (let attempt = 0; attempt < 18; attempt++) {
      signal.throwIfAborted();
      const state = await this.check(pending);
      if (state !== 'pending') return state;
      await delay(1_000);
    }
    return 'pending';
  }
}
