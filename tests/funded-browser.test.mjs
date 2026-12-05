import react from '@vitejs/plugin-react';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { encodeAccount } from '../src/funded/idl.ts';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { chromium } from 'playwright-core';
import { createServer as createFrontendServer } from 'vite';

const root = new URL('../', import.meta.url);
const idl = JSON.parse(readFileSync(new URL('src/fuzzy_markets.json', root)));
const program = new PublicKey(idl.address);
const artifact = fileURLToPath(new URL('target/deploy/fuzzy_markets.so', root));
const sponsor = Keypair.generate();
const trader = Keypair.generate();
const signers = [sponsor, trader];
const directory = mkdtempSync(join(tmpdir(), 'fuzzy-browser-'));
const children = [];
const frontends = [];
const label = 'Browser test market';
let browser;
let connection;
let website;
let disabledSite;

const bn = BigInt;

function pda(prefix, ...values) {
  return PublicKey.findProgramAddressSync([Buffer.from(prefix), ...values], program)[0];
}

async function expiredMarket() {
  const nonce = bn(99);
  const nonceBytes = Buffer.alloc(8);
  nonceBytes.writeBigUInt64LE(nonce);
  const market = pda('funded-market', sponsor.publicKey.toBuffer(), nonceBytes);
  const vault = pda('funded-vault', market.toBuffer());
  const position = pda('funded-position', market.toBuffer(), trader.publicKey.toBuffer());
  async function account(address, name, space, value, lamports) {
    const raw = encodeAccount(name, value);
    const data = Buffer.concat([raw, Buffer.alloc(space - raw.length)]);
    const path = join(directory, address.toBase58() + '.json');
    writeFileSync(path, JSON.stringify({ pubkey: address.toBase58(), account: {
      owner: idl.address, lamports, data: [data.toString('base64'), 'base64'], executable: false, rentEpoch: 0
    } }));
    return ['--account', address.toBase58(), path];
  }
  return [
    ...await account(market, 'FundedMarket', 507, {
      sponsor: sponsor.publicKey, nonce, close_slot: bn(0), sequence: bn(1), exposures: [10000, 0, 0, 0].map(bn),
      question: 'Expired fixture market', outcomes: ['Yes', 'No'], resolution_deadline: bn(1),
      status: { Open: {} }, winner: null, evidence_hash: Array(32).fill(0),
      total_paid: bn(3_500_000), remaining_liability: bn(0)
    }, 10_000_000),
    ...await account(vault, 'MarketVault', 40, { market }, 1_000_000_000),
    ...await account(position, 'FundedPosition', 113, {
      market, trader: trader.publicKey, exposures: [10000, 0, 0, 0].map(bn), paid_lamports: bn(3_500_000), claimed: false
    }, 10_000_000)
  ];
}

async function availablePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function launch(command, args, env = process.env) {
  const process = spawn(command, args, { cwd: root, env });
  const child = { process, logs: '', error: null };
  process.on('error', error => { child.error = error; });
  for (const stream of [process.stdout, process.stderr]) stream.on('data', bytes => { child.logs = (child.logs + bytes).slice(-16_000); });
  children.push(child);
  return child;
}

async function waitFor(check, child, description, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && !child.error && child.process.exitCode === null) {
    try { if (await check()) return; } catch { /* Try again as the local service starts. */ }
    await delay(250);
  }
  const logFile = join(directory, 'ledger', 'validator.log');
  throw new Error(description + ': ' + (child.error ?? child.logs) +
    (existsSync(logFile) ? readFileSync(logFile, 'utf8').slice(-4_000) : ''));
}

async function startFrontend(env = {}) {
  const port = await availablePort();
  const config = {
    VITE_FUNDED_LOCAL_RPC: '', VITE_FUNDED_LOCAL_GENESIS: '', VITE_FUNDED_LOCAL_PROGRAM_SHA256: '', ...env
  };
  const server = await createFrontendServer({
    configFile: false,
    root: fileURLToPath(root),
    plugins: [react()],
    cacheDir: join(directory, 'vite-' + port),
    define: Object.fromEntries(Object.entries(config).map(([name, value]) => ['import.meta.env.' + name, JSON.stringify(value)])),
    server: { host: '127.0.0.1', port, strictPort: true }
  });
  frontends.push(server);
  await server.listen();
  return 'http://127.0.0.1:' + port;
}

before(async () => {
  assert.ok(existsSync(artifact), 'Build the local SBF artifact first');
  const rpcPort = await availablePort();
  const rpc = 'http://127.0.0.1:' + rpcPort;
  connection = new Connection(rpc, 'confirmed');
  const validator = launch('solana-test-validator', [
    '--ledger', join(directory, 'ledger'), '--bind-address', '127.0.0.1',
    '--rpc-port', String(rpcPort), '--gossip-port', String(await availablePort()),
    '--faucet-port', String(await availablePort()), '--mint', sponsor.publicKey.toBase58(),
    '--bpf-program', idl.address, artifact, ...await expiredMarket()
  ]);
  await waitFor(async () => await connection.getBalance(sponsor.publicKey) > 100_000_000_000, validator, 'Validator did not start');
  const validity = await connection.getLatestBlockhash();
  const transfer = new Transaction({ feePayer: sponsor.publicKey, ...validity }).add(SystemProgram.transfer({
    fromPubkey: sponsor.publicKey, toPubkey: trader.publicKey, lamports: 1_000_000_000
  }));
  transfer.sign(sponsor);
  const signature = await connection.sendRawTransaction(transfer.serialize(), { preflightCommitment: 'confirmed' });
  await waitFor(async () => (await connection.getSignatureStatuses([signature])).value[0]?.confirmationStatus === 'confirmed',
    validator, 'Fixture funding did not confirm');
  const [genesis, executable] = await Promise.all([connection.getGenesisHash(), connection.getAccountInfo(program)]);
  assert.ok(executable?.executable);
  const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
  const container = await connection.getAccountInfo(new PublicKey(executable.data.subarray(4)));
  assert.ok(container);
  assert.equal(createHash('sha256').update(container.data.subarray(45)).digest('hex'), digest);
  [website, disabledSite] = await Promise.all([startFrontend({
    VITE_FUNDED_LOCAL_RPC: rpc, VITE_FUNDED_LOCAL_GENESIS: genesis, VITE_FUNDED_LOCAL_PROGRAM_SHA256: digest
  }), startFrontend()]);
  browser = await chromium.launch({
    executablePath: process.env.FUNDED_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  });
}, { timeout: 90_000 });

after(async () => {
  await browser?.close();
  await Promise.all(frontends.map(frontend => frontend.close()));
  await Promise.all(children.map(async ({ process }) => {
    if (!process.pid || process.exitCode !== null || process.signalCode !== null) return;
    const exited = once(process, 'exit');
    process.kill('SIGTERM');
    const timer = setTimeout(() => process.kill('SIGKILL'), 4_000);
    try { await exited; } finally { clearTimeout(timer); }
  }));
  rmSync(directory, { recursive: true, force: true });
});

async function pageWithWallet(initialOwner = 0) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.exposeFunction('signFixture', (data, owner) => {
    const tx = Transaction.from(Buffer.from(data));
    const signer = signers[owner];
    assert.ok(tx.feePayer.equals(signer.publicKey));
    assert.ok(tx.instructions.every(ix => ix.programId.equals(program)));
    tx.partialSign(signer);
    return [...tx.serialize()];
  });
  await page.addInitScript(({ identities, initialOwner }) => {
    let active = [];
    let chosen = initialOwner;
    let reject = false;
    const listeners = new Set();
    const accounts = identities.map(key => ({ address: key.address, publicKey: new Uint8Array(key.bytes),
      chains: ['solana:localnet', 'solana:devnet'], features: ['solana:signTransaction'] }));
    function change(index) {
      chosen = index;
      active = [accounts[index]];
      for (const listener of listeners) listener({ accounts: active });
    }
    window.fixtureReject = () => { reject = true; };
    const wallet = {
      version: '1.0.0', name: 'Fixture Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',
      get accounts() { return active; }, chains: ['solana:localnet', 'solana:devnet'],
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => { change(chosen); return { accounts: active }; } },
        'standard:events': { version: '1.0.0', on: (_, callback) => { listeners.add(callback); return () => listeners.delete(callback); } },
        'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy'],
          signTransaction: async (...inputs) => {
            if (reject) { reject = false; throw new Error('User rejected signing'); }
            return Promise.all(inputs.map(async input => ({
              signedTransaction: new Uint8Array(await window.signFixture([...input.transaction], chosen))
            })));
          }
        }
      }
    };
    window.addEventListener('wallet-standard:app-ready', event => event.detail.register(wallet));
  }, { identities: signers.map(key => ({ address: key.publicKey.toBase58(), bytes: [...key.publicKey.toBytes()] })), initialOwner });
  await page.goto(website);
  await page.getByRole('button', { name: 'Funded mode', exact: true }).click();
  await page.getByRole('button', { name: 'Select Wallet', exact: true }).click();
  await page.getByRole('button', { name: 'Fixture Wallet' }).click();
  await page.getByText('Local wallet balance').waitFor();
  return page;
}

async function confirmed(page) {
  await page.getByText('Transaction confirmed.', { exact: true }).waitFor({ timeout: 25_000 });
}

async function screenshot(page, filename) {
  if (!process.env.FUNDED_SCREENSHOT_DIR) return;
  mkdirSync(process.env.FUNDED_SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(process.env.FUNDED_SCREENSHOT_DIR, filename), fullPage: true, animations: 'disabled' });
}

async function mockBoundaryCandles(page, ticks = () => '100.00000000') {
  await page.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com|api\.binance\.us)\/api\/v3\/klines\?/, async route => {
    const url = new URL(route.request().url());
    const boundary = Number(url.searchParams.get('endTime')) + 1;
    const asset = url.searchParams.get('symbol').replace('USDT', '');
    const price = ticks(boundary, asset, url.hostname);
    const headers = { 'access-control-allow-origin': '*' };
    if (price === null || typeof price === 'number') await route.fulfill({ status: price ?? 503, headers });
    else await route.fulfill({ headers, json: [[boundary - 60_000, '', '', '', price, '1', boundary - 1, '1', 1]] });
  });
}

async function buyDemo(page) {
  const buy = page.getByRole('button', { name: 'Buy prediction', exact: true });
  await buy.click();
  await buy.waitFor({ state: 'visible' });
}

test('unconfigured deployment keeps the existing demo available and funded actions disabled', async () => {
  const page = await browser.newPage();
  const rpcRequests = [];
  page.on('request', req => { if (req.method() === 'POST') rpcRequests.push(req.url()); });
  try {
    await mockBoundaryCandles(page);
    await page.goto(disabledSite);
    await page.getByRole('heading', { name: 'Which cryptocurrency will perform best?' }).waitFor();
    await page.locator('.selection-button').filter({ hasText: 'SOL' }).click();
    await page.getByRole('button', { name: 'Buy prediction', exact: true }).click();
    await page.getByRole('button', { name: 'Funded mode' }).click();
    await page.getByText('Funded transactions are disabled', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create and fund market' }).count(), 0);
    assert.deepEqual(rpcRequests, []);
    await page.getByRole('button', { name: 'Demo mode' }).click();
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await page.locator('.position-card').filter({ hasText: 'SOL' }).waitFor();
  } finally { await page.close(); }
});

test('demo quote and Portfolio helper use exact charges and live model estimates', async () => {
  const page = await browser.newPage();
  const time = Date.UTC(2026, 11, 3, 12, 2);
  try {
    await page.clock.install({ time });
    await mockBoundaryCandles(page);
    await page.route('**/api/demo-current-prices?*', route => route.fulfill({ json: {
      source: 'Binance', quote: 'USDT',
      prices: { SOL: 100, BTC: 100, ETH: 100, BNB: 100 },
      observedAt: { SOL: time, BTC: time, ETH: time, BNB: time },
    } }));
    await page.goto(disabledSite);
    const amount = page.getByLabel('Spend (credits)');
    const buy = page.getByRole('button', { name: 'Buy prediction' });
    await page.getByRole('button', { name: 'Custom', exact: true }).click();
    await page.getByRole('slider', { name: 'SOL confidence' }).fill('100');
    await page.getByRole('slider', { name: 'ETH confidence' }).fill('60');
    await amount.fill('0');
    await page.getByText('Enter an amount greater than zero.').waitFor();
    assert.equal(await buy.isEnabled(), false);
    await amount.fill('0.001');
    await page.getByText('Enter credits with up to 2 decimal places.').waitFor();
    assert.equal(await buy.isEnabled(), false);
    await amount.fill('0.01');
    const actualCharge = page.locator('.total-cost').getByText('0.01 credits', { exact: true });
    await actualCharge.waitFor();
    await amount.fill('10');
    const eth = page.getByRole('table', { name: /If this trade executes/ }).getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'ETH', exact: true }) });
    const helper = page.locator('.trade-panel .helper-details');
    await helper.getByText(/Expected net/).waitFor();
    await helper.locator('summary').click();
    const value = helper.locator('.summary-row').filter({ hasText: 'Model fair value' }).locator('strong');
    const priorValue = await value.innerText();
    const previousQuote = await eth.innerText();
    await page.getByRole('slider', { name: 'ETH confidence' }).fill('80');
    assert.notEqual(await eth.innerText(), previousQuote);
    assert.notEqual(await value.innerText(), priorValue);
    const savedFairValue = await value.innerText();
    const savedEthPayout = await eth.locator('td').nth(1).innerText();
    await page.locator('.total-cost').getByText('10.00 credits', { exact: true }).waitFor();
    await page.getByText('Maximum possible loss', { exact: true }).waitFor();
    await buy.click();
    await page.locator('.wallet-display').getByText('990.00 credits', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Standard', exact: true }).click();
    for (const asset of ['SOL', 'BTC', 'ETH', 'BNB']) {
      await page.locator('.selection-button').filter({ hasText: asset }).click();
    }
    await amount.fill('2000');
    await page.getByText('Unspent (share precision or limit)', { exact: true }).waitFor();
    await page.getByText('Insufficient demo credits for this quote.', { exact: true }).waitFor();
    assert.equal(await buy.isEnabled(), false);
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    const position = page.locator('.position-card');
    await position.locator('.summary-row').filter({ hasText: 'Amount spent' })
      .getByText('10.00 credits', { exact: true }).waitFor();
    await position.getByText(/Expected net/).waitFor();
    await position.locator('summary').click();
    const positionEth = position.getByRole('table', { name: /settles with a winner/ })
      .getByRole('row', { name: /^ETH / });
    assert.equal(await positionEth.locator('td').first().innerText(), savedEthPayout);
    assert.equal(await position.locator('.summary-row').filter({ hasText: 'Model fair value' })
      .locator('strong').innerText(), savedFairValue);
  } finally { await page.close(); }
});

test('mobile demo carries the traded book into Analysis with a complete fallback feed', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const observed = Math.floor(Date.now() / 1000);
  await page.route(/^https:\/\/(data-api\.binance\.vision|api\.binance\.com)\//, route =>
    route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*' } }));
  await page.route('https://api.coingecko.com/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: Object.fromEntries(Object.entries({ bitcoin: 90000, ethereum: 3000, solana: 150, binancecoin: 600 })
      .map(([asset, usd]) => [asset, { usd, last_updated_at: observed }]))
  }));
  try {
    await mockBoundaryCandles(page);
    await page.goto(disabledSite);
    await page.locator('.selection-button').filter({ hasText: 'SOL' }).click();
    await page.locator('.selection-button').filter({ hasText: 'ETH' }).click();
    await page.getByRole('button', { name: 'Buy prediction', exact: true }).click();
    await page.getByRole('button', { name: 'Analysis', exact: true }).click();
    await page.getByText('Live · CoinGecko · USD').waitFor();
    await page.getByText('Indicative prices only', { exact: true }).waitFor();
    await page.locator('.price-feed-status time[datetime]').waitFor();
    await screenshot(page, 'mobile-feed-status.png');
    await page.getByText('3,000 USD', { exact: true }).waitFor();
    for (const [name, implied] of [['Solana', '27.4%'], ['Bitcoin', '22.6%'], ['Ethereum', '27.4%']]) {
      await page.locator('.price-card').filter({ hasText: name }).getByText('market ' + implied).waitFor();
    }
    const level = page.locator('.analysis-card').filter({ hasText: 'Hypothetical BTC threshold' });
    await level.getByLabel('Scenario YES price (%)').fill('70');
    await level.getByText('70.0%', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await page.locator('.position-card').filter({ hasText: 'SOL or ETH' }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('offline practice settles a fuzzy prediction without touching the demo ledger or wallet', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route(/\/api\/demo-(candles|current-prices)\?/, route =>
    route.fulfill({ status: 502, json: { error: 'Offline fixture' } }));
  try {
    await page.goto(disabledSite);
    await page.getByText('Opening prices unavailable', { exact: true }).waitFor();
    await page.getByText('Live prices unavailable', { exact: true }).waitFor();
    await screenshot(page, 'desktop-feed-paused.png');
    await page.getByRole('button', { name: 'Try simulated practice' }).click();
    await page.getByRole('heading', { name: 'Try a fuzzy prediction' }).waitFor();
    await page.getByRole('slider', { name: 'SOL weight' }).fill('15');
    await page.getByLabel('Spend (practice credits)').fill('0.001');
    await page.getByRole('alert').waitFor();
    const buy = page.getByRole('button', { name: 'Place practice prediction' });
    assert.equal(await buy.isEnabled(), false);
    await page.getByLabel('Spend (practice credits)').fill('0');
    await page.getByText('Enter an amount greater than zero.').waitFor();
    assert.equal(await buy.isEnabled(), false);
    await page.getByLabel('Spend (practice credits)').fill('10');
    const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'SOL', exact: true }) });
    const payout = await row.locator('td').first().innerText();
    const profit = await row.locator('td').last().innerText();
    await screenshot(page, 'desktop-practice-build.png');
    await buy.click();
    const portfolio = page.getByRole('region', { name: 'Practice Portfolio' });
    await portfolio.getByText('90.00 credits', { exact: true }).waitFor();
    const odds = page.getByRole('table', { name: 'Market-implied odds before and after your prediction' });
    const eth = odds.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'ETH', exact: true }) });
    assert.equal(await eth.locator('td').first().textContent(), '25.00%');
    assert.ok(parseFloat(await eth.locator('td').last().innerText()) > 25);
    await screenshot(page, 'desktop-practice-odds.png');
    assert.equal(await page.getByRole('button', { name: 'Select Wallet', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Settle simulated round' }).click();
    await page.getByText('SOL won with the highest simulated return.').waitFor();
    for (const [label, value] of [['Payout credited', payout], ['Net P&L', profit]]) {
      await portfolio.locator('.summary-row').filter({ hasText: label }).getByText(value + ' credits', { exact: true }).waitFor();
    }
    await page.setViewportSize({ width: 320, height: 640 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await screenshot(page, 'mobile-practice-result.png');
    await page.getByRole('button', { name: 'Demo mode', exact: true }).click();
    await page.locator('.wallet-display').getByText('1000.00 credits', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await page.getByText('No positions yet', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('timed demo rolls to a new book, settles trades, refunds an outage and persists across tabs', async () => {
  const original = Date.UTC(2026, 7, 8, 12, 4, 20);
  const firstOpen = Date.UTC(2026, 7, 8, 12, 0);
  const firstClose = Date.UTC(2026, 7, 8, 12, 5);
  const unavailable = Date.UTC(2026, 7, 8, 12, 15);
  const context = await browser.newContext();
  const page = await context.newPage();
  const price = (boundary, asset, host) => {
    const us = host === 'api.binance.us';
    if (boundary === firstOpen && !us) return 451;
    if (boundary === unavailable) return null;
    if (boundary === firstClose) {
      const winner = us ? 'SOL' : 'ETH';
      return asset === winner ? '96.00000000' : '90.00000000';
    }
    return '100.00000000';
  };
  try {
    await page.clock.install({ time: original });
    await mockBoundaryCandles(page, price);
    await page.goto(disabledSite);
    const timeframes = page.getByRole('navigation', { name: 'Market timeframe' });
    for (const label of ['5 minutes', '15 minutes', '1 hour', '24 hours']) {
      await timeframes.getByRole('button', { name: label, exact: true }).waitFor();
    }
    await page.getByText('Open market', { exact: true }).waitFor();
    await page.getByText('Settlement: Binance.US spot', { exact: false }).waitFor();
    const before = await page.getByTestId('market-countdown').innerText();
    await page.clock.fastForward(2_000);
    assert.notEqual(await page.getByTestId('market-countdown').innerText(), before);
    assert.equal(await page.getByText('Resolve market', { exact: true }).count(), 0);
    await page.locator('.selection-button').filter({ hasText: 'SOL' }).click();
    await buyDemo(page);
    await page.locator('.selection-button').filter({ hasText: 'SOL' }).click();
    await page.locator('.selection-button').filter({ hasText: 'ETH' }).click();
    await buyDemo(page);
    await page.getByRole('button', { name: '15 minutes', exact: true }).click();
    await page.getByText('0 trades', { exact: true }).waitFor();
    await buyDemo(page);
    await page.locator('.wallet-display').getByText('970.00 credits', { exact: true }).waitFor();

    const second = await context.newPage();
    await mockBoundaryCandles(second, price);
    await second.goto(disabledSite);
    await second.locator('.wallet-display').getByText('970.00 credits', { exact: true }).waitFor();

    await page.clock.fastForward(75_000);
    await page.getByRole('button', { name: '5 minutes', exact: true }).click();
    await page.locator('.market-results').getByText('Winner: SOL').waitFor();
    await page.getByText('0 trades', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await page.getByText('Won', { exact: true }).waitFor();
    await page.getByText('Lost', { exact: true }).waitFor();
    await page.getByText('50.0%', { exact: true }).waitFor();
    await second.locator('.wallet-display').getByText('1005.11 credits', { exact: true }).waitFor();
    await second.close();

    await page.clock.fastForward(13 * 60_000);
    await page.getByText('Refunded', { exact: true }).waitFor();
    await page.getByText('Refund credited', { exact: true }).waitFor();
    await page.locator('.wallet-display').getByText('1015.11 credits', { exact: true }).waitFor();
    await page.reload();
    await page.locator('.wallet-display').getByText('1015.11 credits', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await page.getByText('Refunded', { exact: true }).waitFor();
    await page.getByText('Won', { exact: true }).waitFor();
    await page.getByText('Lost', { exact: true }).waitFor();
    await page.locator('.wallet-display').getByText('1015.11 credits', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Markets', exact: true }).click();
    await page.getByRole('button', { name: '15 minutes', exact: true }).click();
    await page.getByText('Opening prices unavailable', { exact: true }).waitFor();
    await page.getByText('Why is trading paused?', { exact: true }).click();
    await page.getByText('Retrying automatically.', { exact: false }).waitFor();
    await page.locator('.selection-button').filter({ hasText: 'SOL' }).click();
    assert.equal(await page.getByRole('button', { name: 'Buy prediction' }).isEnabled(), false);
  } catch (error) {
    const ui = await page.locator('.dashboard').innerText({ timeout: 1_000 }).catch(() => '');
    throw new Error(ui.slice(0, 2500), { cause: error });
  } finally {
    await context.close();
  }
});

test('browser signs local funded creation, both purchase modes, sponsor resolution and portfolio claim', async () => {
  let page = await pageWithWallet();
  try {
    await page.getByRole('button', { name: 'Create market', exact: true }).click();
    await page.getByLabel('Question', { exact: true }).fill(label);
    await page.getByLabel('Outcomes, one per line').fill('Yes\nNo');
    await page.getByLabel('Trading duration in slots').fill('90');
    await page.getByLabel('Sponsor seed in SOL').fill('999999999');
    await page.getByRole('button', { name: 'Create and fund market' }).click();
    await page.getByRole('alert').filter({ hasText: 'Insufficient local SOL' }).waitFor();
    await page.getByLabel('Sponsor seed in SOL').fill('1.4');
    await page.getByRole('button', { name: 'Create and fund market' }).click();
    await confirmed(page);

    await page.close();
    page = await pageWithWallet(1);
    await page.getByLabel('Market', { exact: true }).selectOption({ label });
    await page.getByRole('checkbox', { name: 'No', exact: true }).check();
    const spend = page.getByLabel('Spend (SOL)', { exact: true });
    await spend.fill('0');
    await page.getByText('Enter an amount greater than zero.').waitFor();
    await spend.fill('0.000000001');
    await page.getByText('This amount cannot buy one whole share', { exact: false }).waitFor();
    await spend.fill('20');
    await page.getByText('Insufficient SOL for the maximum charge, fee, and position rent.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Buy with local SOL' }).isEnabled(), false);
    await spend.fill('0.02');
    await page.locator('dl > div').filter({ hasText: 'Quoted charge' }).getByText('0.02 SOL', { exact: true }).waitFor();
    await page.locator('dl > div').filter({ hasText: 'Maximum trade charge' }).getByText('0.02 SOL', { exact: true }).waitFor();
    for (const copy of ['Estimated network fee', 'Position rent', 'Maximum estimated wallet debit',
      'Estimated total wallet debit', 'Gross payout', 'Trade net P&L at cap']) {
      await page.getByText(copy, { exact: true }).waitFor();
    }
    await screenshot(page, 'fuzzy-funded-quote.png');
    await page.evaluate(() => window.fixtureReject());
    await page.getByRole('button', { name: 'Buy with local SOL' }).click();
    await page.getByRole('alert').filter({ hasText: 'wallet rejected' }).waitFor();
    await page.getByRole('button', { name: 'Buy with local SOL' }).click();
    await confirmed(page);
    await page.getByText('Quote is stale or expired', { exact: false }).waitFor();

    await page.getByLabel('Prediction type').selectOption('weighted');
    await page.getByLabel('Yes weight (%)').fill('20');
    await page.getByLabel('No weight (%)').fill('60');
    await spend.fill('0.0041');
    await page.getByText('Unspent at quoted price', { exact: true }).waitFor();
    await page.locator('dl > div').filter({ hasText: 'Whole shares' }).getByText('1', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Buy with local SOL' }).click();
    await confirmed(page);
    await page.getByRole('button', { name: 'Funded portfolio', exact: true }).click();
    const position = page.getByRole('article').filter({ hasText: label });
    await position.getByText('Yes · potential payout 0.022 SOL').waitFor();
    await position.getByText('No · potential payout 0.026 SOL').waitFor();

    await page.close();
    page = await pageWithWallet();
    await page.getByLabel('Market', { exact: true }).selectOption({ label });
    await page.getByRole('heading', { name: 'Resolve as sponsor' }).waitFor({ timeout: 65_000 });
    await page.getByLabel('Resolution evidence hash').fill('ab'.repeat(32));
    await page.getByRole('button', { name: 'Resolve market' }).click();
    await confirmed(page);
    await page.getByText('Winner: Yes', { exact: true }).waitFor();

    await page.close();
    page = await pageWithWallet(1);
    await page.getByRole('button', { name: 'Funded portfolio', exact: true }).click();
    const winningPosition = page.getByRole('article').filter({ hasText: label });
    await winningPosition.getByText('Claimable 0.022 SOL').waitFor();
    await screenshot(page, 'fuzzy-funded-portfolio.png');
    await winningPosition.getByRole('button', { name: 'Claim payout' }).click();
    await confirmed(page);
    await winningPosition.getByText('Claimed', { exact: false }).waitFor();
    assert.equal(await winningPosition.getByRole('button', { name: 'Claim payout' }).count(), 0);
  } catch (error) {
    const ui = await page.locator('.funded-shell').innerText({ timeout: 1_000 }).catch(() => '');
    throw new Error(ui, { cause: error });
  } finally { await page.close(); }
}, { timeout: 145_000 });

test('an expired market can be cancelled by a non-sponsor and refunded through the portfolio', async () => {
  const page = await pageWithWallet(1);
  try {
    await page.getByLabel('Market', { exact: true }).selectOption({ label: 'Expired fixture market' });
    await page.getByText('Cancellation available', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resolve market' }).count(), 0);
    await page.getByRole('button', { name: 'Cancel market' }).click();
    await confirmed(page);
    await page.getByRole('button', { name: 'Funded portfolio', exact: true }).click();
    const position = page.getByRole('article').filter({ hasText: 'Expired fixture market' });
    await position.getByText('Claimable 0.0035 SOL').waitFor();
    await position.getByRole('button', { name: 'Request refund' }).click();
    await confirmed(page);
    await position.getByText('Claimed', { exact: false }).waitFor();
  } catch (error) {
    const ui = await page.locator('.funded-shell').innerText({ timeout: 1_000 }).catch(() => '');
    throw new Error(ui, { cause: error });
  } finally { await page.close(); }
}, { timeout: 50_000 });

test('a local RPC outage pauses funded actions and recovers after refreshing', async () => {
  const page = await pageWithWallet();
  const rpc = connection.rpcEndpoint;
  async function failRpc(route) {
    if (route.request().method() === 'POST') await route.abort();
    else await route.continue();
  }
  try {
    await page.getByRole('button', { name: 'Create market', exact: true }).click();
    await page.route(rpc + '/', failRpc);
    await page.getByRole('button', { name: 'Refresh on-chain data' }).click();
    await page.getByRole('alert').filter({ hasText: 'Funded actions are paused' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create and fund market' }).isEnabled(), false);
    await page.unroute(rpc + '/', failRpc);
    await page.getByRole('button', { name: 'Refresh on-chain data' }).click();
    await page.getByRole('alert').filter({ hasText: 'Funded actions are paused' }).waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: 'Create and fund market' }).isEnabled(), true);
  } finally { await page.close(); }
});
