import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useWallet, type WalletContextState } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { PublicKey } from '@solana/web3.js';
import {
  FundedClient, marketSpace, transactionError, vaultSpace,
  type BuyQuote, type Market, type Pending, type Position, type Prepared, type Selection
} from './client.ts';
import {
  entitlement, formatSol, marketActions, MAX_TRADING_SLOTS, MAX_U64, minimumSeed, parseSol, parseUnsigned,
  payout, priceImpact, quoteCap, RESOLUTION_WINDOW, selectionWeights, type LocalConfig
} from './model.ts';

type Snapshot = Awaited<ReturnType<FundedClient['snapshot']>>;
type Run = (prepare: (wallet: PublicKey) => Promise<Prepared>) => Promise<void>;
type Status = { message: string; error?: boolean };
type PendingState = { signature: string; lastValidBlockHeight: number; blockhash: string };

export default function FundedApp({ config }: { config: LocalConfig | null }) {
  const wallet = useWallet();
  const client = useMemo(() => config ? new FundedClient(config) : null, [config]);
  return client
    ? <FundedSession key={wallet.publicKey?.toBase58() ?? 'disconnected'} client={client} wallet={wallet} />
    : <main className="app-shell funded-shell"><div className="funded-panel">
      <h1>Funded markets</h1>
      <p>Funded transactions are disabled on this site. The existing Devnet program is not enabled for funded trading.</p>
      <p>The funded interface can be tested with an explicitly configured local validator and fixture SOL.</p>
    </div></main>;
}

function storedPending(key: string): Pending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as PendingState | null;
    if (!value || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value.signature) ||
      !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.blockhash) ||
      !Number.isSafeInteger(value.lastValidBlockHeight) || value.lastValidBlockHeight < 0) return null;
    return value;
  } catch { return null; }
}

function FundedSession({ client, wallet }: { client: FundedClient; wallet: WalletContextState }) {
  const { publicKey, signTransaction } = wallet;
  const identity = publicKey?.toBase58();
  const storageKey = 'fuzzy-local-pending-' + client.config.genesis + '-' + identity;
  const [pending, setPending] = useState(() => storedPending(storageKey));
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const [page, setPage] = useState<'markets' | 'portfolio' | 'create'>('markets');
  const [selected, setSelected] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [readError, setReadError] = useState('');
  const [revision, refresh] = useState(0);
  const [notice, setNotice] = useState<Status | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        await client.verify();
        const data = await client.snapshot(publicKey ?? undefined);
        if (active) { setSnapshot(data); setReadError(''); }
      } catch (error) {
        if (active) setReadError(transactionError(error));
      }
      if (active) timer = setTimeout(() => void load(), 4_000);
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [client, publicKey, revision]);

  function track(value: Pending | null) {
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch { /* The current session still tracks confirmation in memory. */ }
    setPending(value);
  }

  async function finish(value: Pending, signal: AbortSignal) {
    await client.verify();
    const result = await client.wait(value, signal);
    if (signal.aborted) return;
    if (result === 'pending') {
      setNotice({ message: 'Confirmation is pending. Check the transaction before trying again.' });
      return;
    }
    track(null);
    setNotice(result === 'confirmed' ? { message: 'Transaction confirmed.' } :
      { message: 'The transaction expired without confirmation. Review the current state before retrying.', error: true });
    refresh(current => current + 1);
  }

  function failed(error: unknown, signal: AbortSignal) {
    if (signal.aborted) return;
    const message = transactionError(error);
    if (message.startsWith('The submitted transaction failed on-chain.')) track(null);
    setNotice({ message, error: true });
  }

  const run: Run = async prepare => {
    if (!publicKey || !signTransaction || pending || inFlight.current || readError || !snapshot || !lifetime.current) return;
    const { signal } = lifetime.current;
    inFlight.current = true;
    setBusy(true);
    setNotice({ message: 'Checking the transaction and local SOL balance…' });
    try {
      const prepared = await prepare(publicKey);
      if (signal.aborted) return;
      setNotice({ message: 'Approve in your wallet. Estimated network fee: ' + formatSol(prepared.fee) + '.' });
      const value = await client.submit(prepared, publicKey, signTransaction, track, signal);
      if (signal.aborted) return;
      setNotice({ message: 'Transaction submitted. Waiting for confirmation…' });
      await finish(value, signal);
    } catch (error) {
      failed(error, signal);
    } finally {
      inFlight.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  async function checkPending() {
    if (!pending || inFlight.current || !lifetime.current) return;
    const { signal } = lifetime.current;
    inFlight.current = true;
    setBusy(true);
    setNotice({ message: 'Checking confirmation…' });
    try { await finish(pending, signal); }
    catch (error) { failed(error, signal); }
    finally {
      inFlight.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  const disabled = busy || Boolean(pending || readError) || !publicKey || !signTransaction || !snapshot;
  const market = snapshot?.markets.find(item => item.address.toBase58() === selected) ?? snapshot?.markets[0];

  return <main className="app-shell funded-shell">
    <div className="funded-header">
      <div><h1>Funded markets</h1><p>Local validator · Fixture SOL</p></div>
      <div className="funded-wallet"><WalletMultiButton />
        {snapshot?.balance != null && <small>Local wallet balance {snapshot.balanceIsLowerBound ? '≥ ' : ''}{formatSol(snapshot.balance)}</small>}
      </div>
    </div>
    <p className="funded-notice">Markets use trusted sponsor resolution. The program records the sponsor’s evidence hash and does not independently verify the outcome.</p>
    <nav className="funded-nav" aria-label="Funded navigation">
      <button aria-pressed={page === 'markets'} onClick={() => setPage('markets')}>Funded markets</button>
      <button aria-pressed={page === 'portfolio'} onClick={() => setPage('portfolio')}>Funded portfolio</button>
      <button aria-pressed={page === 'create'} onClick={() => setPage('create')}>Create market</button>
      <button onClick={() => refresh(current => current + 1)}>Refresh on-chain data</button>
    </nav>
    {readError && <p role="alert" className="funded-error">{readError} Funded actions are paused.</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'funded-error' : 'funded-notice'}>{notice.message}</p>}
    {pending && <div className="funded-notice"><p>Transaction awaiting confirmation</p>
      <code>{pending.signature}</code> <button disabled={busy} onClick={() => void checkPending()}>Check confirmation</button>
    </div>}
    {!snapshot && !readError && <p role="status">Verifying the local validator…</p>}
    {!identity && <p>Connect a test wallet to view funded positions or prepare transactions.</p>}
    {identity && !signTransaction && <p>This wallet must support signing local transactions.</p>}
    {snapshot && page === 'create' && <CreateMarket client={client} run={run} disabled={disabled} />}
    {snapshot && page === 'markets' && (!market ? <p>No funded markets on this validator.</p> : <>
      <label className="funded-field">Market
        <select aria-label="Market" value={market.address.toBase58()} onChange={event => setSelected(event.target.value)}>
          {snapshot.markets.map(item => <option key={item.address.toBase58()} value={item.address.toBase58()}>{item.question}</option>)}
        </select>
      </label>
      <MarketPanel key={market.address.toBase58()} market={market} slot={snapshot.slot} client={client}
        wallet={publicKey} run={run} disabled={disabled} />
    </>)}
    {snapshot && page === 'portfolio' && <Portfolio markets={snapshot.markets} positions={snapshot.positions} client={client} run={run} disabled={disabled} />}
  </main>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="funded-field">{label}{children}</label>;
}

const byteLength = (value: string) => new TextEncoder().encode(value).length;

function CreateMarket({ client, run, disabled }: { client: FundedClient; run: Run; disabled: boolean }) {
  const [question, setQuestion] = useState('');
  const [labels, setLabels] = useState('');
  const [duration, setDuration] = useState('1500');
  const [seed, setSeed] = useState('1.4');
  const outcomes = labels.split('\n').map(label => label.trim()).filter(Boolean);
  const minimum = outcomes.length >= 2 && outcomes.length <= 4 ? minimumSeed(outcomes.length) : null;

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async wallet => {
      const title = question.trim();
      if (!title || byteLength(title) > 200) throw new Error('Enter a question of up to 200 UTF-8 bytes.');
      const neededSeed = minimumSeed(outcomes.length);
      if (new Set(outcomes).size !== outcomes.length || outcomes.some(value => byteLength(value) > 32)) {
        throw new Error('Outcomes must be distinct and at most 32 UTF-8 bytes each.');
      }
      const seedLamports = parseSol(seed);
      if (seedLamports < neededSeed) throw new Error('Seed funding must be at least ' + formatSol(neededSeed) + ', plus rent.');
      const slots = parseUnsigned(duration, MAX_TRADING_SLOTS, 'Trading duration');
      if (slots === 0n) throw new Error('Choose a positive trading duration.');
      const freshSlot = BigInt(await client.connection.getSlot());
      if (freshSlot + slots + RESOLUTION_WINDOW > MAX_U64) throw new Error('The close slot exceeds the supported limit.');
      const nonce = crypto.getRandomValues(new BigUint64Array(1))[0];
      const rent = await client.rent(marketSpace) + await client.rent(vaultSpace);
      return client.prepare(wallet, [client.create(wallet, nonce, title, outcomes, freshSlot + slots, seedLamports)], seedLamports + rent);
    });
  }
  return <form className="funded-panel funded-form" onSubmit={create}>
    <h2>Create a funded market</h2>
    <p>Your local wallet pays the seed, account rent, and transaction fee. You become the resolution sponsor.</p>
    <Field label="Question"><input value={question} onChange={event => setQuestion(event.target.value)} required /></Field>
    <Field label="Outcomes, one per line"><textarea value={labels} onChange={event => setLabels(event.target.value)} rows={4} required /></Field>
    <Field label="Trading duration in slots"><input inputMode="numeric" value={duration} onChange={event => setDuration(event.target.value)} required /></Field>
    <p>Maximum trading duration is {MAX_TRADING_SLOTS.toLocaleString('en-US')} slots. Wall-clock duration varies.</p>
    <Field label="Sponsor seed in SOL"><input inputMode="decimal" value={seed} onChange={event => setSeed(event.target.value)} required /></Field>
    {minimum !== null && <p>Minimum seed {formatSol(minimum)}, plus rent and fee.</p>}
    <button disabled={disabled}>Create and fund market</button>
  </form>;
}

function MarketPanel({ client, market, slot, wallet, run, disabled }: {
  client: FundedClient; market: Market; slot: bigint; wallet: PublicKey | null; run: Run; disabled: boolean
}) {
  const actions = marketActions(market, slot, wallet?.toBase58());
  const [winner, setWinner] = useState('0');
  const [evidence, setEvidence] = useState('');
  const [withdrawal, setWithdrawal] = useState('');
  const [excess, setExcess] = useState<bigint | null>(null);
  const [error, setError] = useState('');
  async function loadExcess() {
    try { setExcess(await client.excess(market)); setError(''); }
    catch (problem) { setExcess(null); setError(transactionError(problem)); }
  }
  return <section className="funded-panel">
    <h2>{market.question}</h2>
    <dl className="funded-stats">
      <div><dt>Status</dt><dd>{actions.status}</dd></div>
      <div><dt>Trading closes at slot</dt><dd>{market.closeSlot.toString()}</dd></div>
      <div><dt>Resolution deadline slot</dt><dd>{market.deadline.toString()}</dd></div>
      <div><dt>Current slot</dt><dd>{slot.toString()}</dd></div>
      <div><dt>Outstanding claims</dt><dd>{formatSol(market.remaining)}</dd></div>
      <div><dt>Total purchases</dt><dd>{formatSol(market.totalPaid)}</dd></div>
    </dl>
    <p>Sponsor <code>{market.sponsor}</code></p>
    {market.winner !== null && <><p>Winner: {market.outcomes[market.winner]}</p><p>Evidence hash <code>{market.evidence}</code></p></>}
    {actions.buy && <Purchase client={client} market={market} slot={slot} wallet={wallet} run={run} disabled={disabled} />}
    {actions.resolve && <form className="funded-form funded-section" onSubmit={event => {
      event.preventDefault();
      void run(async signer => {
        if (!/^[0-9a-f]{64}$/i.test(evidence) || /^0+$/.test(evidence)) throw new Error('Enter a nonzero 64-character hexadecimal evidence hash.');
        const bytes = Array.from(evidence.match(/../g) ?? [], hex => parseInt(hex, 16));
        return client.prepare(signer, [client.lifecycle('resolve_funded_market', market, signer, {
          winner: Number(winner), evidence_hash: bytes
        })]);
      });
    }}>
      <h3>Resolve as sponsor</h3>
      <Field label="Winning outcome"><select value={winner} onChange={event => setWinner(event.target.value)}>
        {market.outcomes.map((name, i) => <option key={name} value={i}>{name}</option>)}
      </select></Field>
      <Field label="Resolution evidence hash"><input value={evidence} onChange={event => setEvidence(event.target.value.trim())} spellCheck={false} required /></Field>
      <button disabled={disabled}>Resolve market</button>
    </form>}
    {actions.cancel && <div className="funded-section"><p>Cancellation is final. Traders can request refunds of recorded purchases.</p>
      <button disabled={disabled} onClick={() => void run(signer =>
        client.prepare(signer, [client.lifecycle('cancel_funded_market', market, signer)]))}>Cancel market</button>
    </div>}
    {actions.withdraw && <form className="funded-form funded-section" onSubmit={event => {
      event.preventDefault();
      void run(async signer => {
        const amount = parseSol(withdrawal);
        if (amount === 0n || amount > await client.excess(market)) throw new Error('The withdrawal exceeds currently available surplus or is zero.');
        return client.prepare(signer, [client.withdraw(market, signer, amount)]);
      });
    }}>
      <h3>Withdraw sponsor surplus</h3>
      <button type="button" onClick={() => void loadExcess()}>Check available surplus</button>
      {excess !== null && <p>Available when checked {formatSol(excess)}</p>}
      {error && <p role="alert">{error}</p>}
      <Field label="Surplus to withdraw in SOL"><input value={withdrawal} onChange={event => setWithdrawal(event.target.value)} inputMode="decimal" required /></Field>
      <button disabled={disabled}>Withdraw surplus</button>
    </form>}
  </section>;
}

interface Preview { quote: BuyQuote; selection: Selection; cap: bigint; fee: bigint; rent: bigint; key: string }

function Purchase({ client, market, slot, wallet, run, disabled }: {
  client: FundedClient; market: Market; slot: bigint; wallet: PublicKey | null; run: Run; disabled: boolean
}) {
  const [mode, setMode] = useState('standard');
  const [standard, setStandard] = useState(() => [market.outcomes[0]]);
  const [weights, setWeights] = useState(['100', '0', '0', '0']);
  const [quantity, setQuantity] = useState('1');
  const [tolerance, setTolerance] = useState('0');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState('');
  const key = JSON.stringify([mode, standard, weights, quantity, tolerance]);
  const stale = !preview || preview.key !== key || preview.quote.sequence !== market.sequence || slot > preview.quote.expires;

  async function fetchQuote(event: FormEvent) {
    event.preventDefault();
    if (!wallet || disabled || quoting) return;
    setQuoting(true);
    setPreview(null);
    setError('');
    try {
      const shares = parseUnsigned(quantity, 1000n, 'Quantity');
      if (shares === 0n) throw new Error('Buy at least one share.');
      const bps = parseUnsigned(tolerance, 1000n, 'Slippage tolerance');
      const percentages = mode === 'standard'
        ? market.outcomes.map(outcome => standard.includes(outcome) ? '100' : '0')
        : weights;
      const selection = { weights: selectionWeights(percentages, market.outcomes.length), quantity: shares };
      const quote = await client.quote(market, wallet, selection);
      const cap = quoteCap(quote.cost, bps);
      const { ixs, rent } = await client.buy(market, wallet, selection, quote, cap);
      const { fee } = await client.prepare(wallet, ixs, cap + rent);
      setPreview({ quote, cap, fee, rent, selection, key });
    } catch (problem) { setError(transactionError(problem)); }
    finally { setQuoting(false); }
  }

  function purchase() {
    if (!preview || stale) return;
    void run(async signer => {
      const currentSlot = BigInt(await client.connection.getSlot());
      if (currentSlot > preview.quote.expires) throw new Error('Your quote expired. Get a new quote before buying.');
      const { ixs, rent } = await client.buy(market, signer, preview.selection, preview.quote, preview.cap);
      return client.prepare(signer, ixs, preview.cap + rent);
    });
  }

  return <form className="funded-form funded-section" onSubmit={event => void fetchQuote(event)}>
    <h3>Buy a prediction</h3>
    <Field label="Prediction type"><select value={mode} onChange={event => setMode(event.target.value)}>
      <option value="standard">Standard</option><option value="weighted">Weighted</option>
    </select></Field>
    {mode === 'standard' ? <fieldset className="funded-outcomes">
      <legend>Outcomes</legend>
      {market.outcomes.map(name => <label key={name}>
        <input type="checkbox" checked={standard.includes(name)} onChange={event => {
          const checked = event.target.checked;
          setStandard(current => checked ? [...current, name] : current.filter(outcome => outcome !== name));
        }} /> {name}
      </label>)}
    </fieldset> : <div className="funded-input-grid">{market.outcomes.map((name, i) =>
      <Field key={name} label={name + ' weight (%)'}><input inputMode="decimal" value={weights[i]} onChange={event =>
        setWeights(current => current.map((value, j) => j === i ? event.target.value : value))} required /></Field>)}</div>}
    <div className="funded-input-grid">
      <Field label="Quantity"><input inputMode="numeric" value={quantity} onChange={event => setQuantity(event.target.value)} required /></Field>
      <Field label="Slippage tolerance (basis points)"><input inputMode="numeric" value={tolerance} onChange={event => setTolerance(event.target.value)} required /></Field>
    </div>
    <p>The purchase is tied to this market sequence. A trade from another wallet requires a fresh quote even within your price cap.</p>
    <button disabled={disabled || quoting}>{quoting ? 'Getting quote…' : 'Get on-chain quote'}</button>
    {error && <p role="alert" className="funded-error">{error}</p>}
    {preview && stale && <p role="status">Quote is stale or expired. Get a fresh quote.</p>}
    {preview && !stale && <>
      <dl className="funded-stats">
        <div><dt>Estimated cost</dt><dd>{formatSol(preview.quote.cost)}</dd></div>
        <div><dt>Maximum trade cost before fees and rent</dt><dd>{formatSol(preview.cap)}</dd></div>
        <div><dt>Estimated network fee</dt><dd>{formatSol(preview.fee)}</dd></div>
        <div><dt>Position rent</dt><dd>{formatSol(preview.rent)}</dd></div>
        <div><dt>Estimated total wallet debit</dt><dd>{formatSol(preview.quote.cost + preview.fee + preview.rent)}</dd></div>
        <div><dt>Quote expires at slot</dt><dd>{preview.quote.expires.toString()}</dd></div>
      </dl>
      <table className="funded-table"><caption>Estimated price impact and potential payout</caption>
        <thead><tr><th>Winner</th><th>LMSR price impact (pp)</th><th>Gross payout if this outcome wins</th></tr></thead>
        <tbody>{priceImpact(market.exposures, preview.selection.weights, preview.selection.quantity, market.outcomes.length)
          .map((impact, i) => <tr key={market.outcomes[i]}><td>{market.outcomes[i]}</td><td>{impact.toFixed(2)}</td>
            <td>{formatSol(payout(BigInt(preview.selection.weights[i]) * preview.selection.quantity))}</td></tr>)}</tbody>
      </table>
      <button type="button" disabled={disabled} onClick={purchase}>Buy with local SOL</button>
    </>}
  </form>;
}

function Portfolio({ markets, positions, client, run, disabled }: {
  markets: Market[]; positions: Position[]; client: FundedClient; run: Run; disabled: boolean
}) {
  const lookup = new Map(markets.map(market => [market.address.toBase58(), market]));
  return <section className="funded-panel">
    <h2>Funded portfolio</h2>
    {!positions.length && <p>No funded positions for this wallet.</p>}
    {positions.map(position => {
      const market = lookup.get(position.market.toBase58());
      if (!market) return <p key={position.address.toBase58()}>Market unavailable for position {position.address.toBase58()}.</p>;
      const amount = entitlement(market, position);
      return <article key={position.address.toBase58()} className="funded-section">
        <h3>{market.question}</h3>
        <p>Purchase payments {formatSol(position.paid)} · {position.claimed ? 'Claimed' : market.status === 'open' ? 'Unsettled' : market.status === 'cancelled' ? 'Refund available' : 'Settled'}</p>
        <ul>{market.outcomes.map((label, i) => <li key={label}>{label} · potential payout {formatSol(payout(position.exposures[i]))}</li>)}</ul>
        {amount !== null && <><p>Claimable {formatSol(amount)}</p>
          <button disabled={disabled} onClick={() => void run(signer => client.prepare(signer, [client.lifecycle('claim_funded_position', market, signer)]))}>
            {market.status === 'cancelled' ? 'Request refund' : 'Claim payout'}
          </button></>}
      </article>;
    })}
  </section>;
}
