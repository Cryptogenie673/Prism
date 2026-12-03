import { execFile } from 'node:child_process';
import { lookup, Resolver } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import { getDefaultAutoSelectFamily, getDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { promisify } from 'node:util';

const run = promisify(execFile);
const targets = [
  'https://api.coingecko.com/api/v3/ping',
  'https://data-api.binance.vision/api/v3/time',
  'https://api.binance.us/api/v3/time',
];
const isWindows = process.platform === 'win32';
const resolver = new Resolver({ timeout: 3_000, tries: 1 });
const has = (key: string) => Boolean(process.env[key] || process.env[key.toLowerCase()]);
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? 'unknown';

console.log(`Node ${process.version} · ${process.platform} ${process.arch}`);
console.log('Proxy variable presence (values omitted)', {
  HTTP_PROXY: has('HTTP_PROXY'), HTTPS_PROXY: has('HTTPS_PROXY'), NO_PROXY: has('NO_PROXY'),
  nodeProxyEnabled: process.env.NODE_USE_ENV_PROXY === '1'
    || process.execArgv.includes('--use-env-proxy')
    || /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS ?? ''),
});
const interfaces = Object.values(networkInterfaces()).flat().filter(entry => entry && !entry.internal);
console.log('Non-loopback IP interfaces (counts only)', {
  IPv4: interfaces.filter(entry => entry?.family === 'IPv4').length,
  IPv6: interfaces.filter(entry => entry?.family === 'IPv6').length,
  autoSelectFamily: getDefaultAutoSelectFamily(),
  familyAttemptMs: getDefaultAutoSelectFamilyAttemptTimeout(),
});

if (isWindows) {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  const read = async (name: string) => {
    try {
      const { stdout } = await run('reg.exe', ['query', key, '/v', name], { timeout: 3_000, windowsHide: true });
      return stdout;
    } catch {
      return '';
    }
  };
  const [manual, pac] = await Promise.all([read('ProxyEnable'), read('AutoConfigURL')]);
  console.log('Windows current-user proxy settings (values omitted)', {
    manualConfigured: /REG_DWORD\s+0x1\b/i.test(manual),
    pacConfigured: /REG_(?:EXPAND_)?SZ\s+\S/i.test(pac),
  });
}

const nodeProbe = `
const started = Date.now();
try {
  const response = await fetch(process.argv[1], { signal: AbortSignal.timeout(12_000) });
  console.log(JSON.stringify({ http: response.status, ms: Date.now() - started }));
  await response.body?.cancel();
} catch (error) {
  const codes = [];
  const visit = (cause, depth = 0) => {
    if (!cause || depth > 6) return;
    if (cause.code) codes.push(cause.code);
    const proxy = cause.message?.match(/Proxy response \\((\\d{3})\\)/)?.[1];
    if (proxy) codes.push('PROXY_HTTP_' + proxy);
    visit(cause.cause, depth + 1);
    if (Array.isArray(cause.errors)) cause.errors.forEach(item => visit(item, depth + 1));
  };
  visit(error);
  console.log(JSON.stringify({ error: error.name, codes: [...new Set(codes)], ms: Date.now() - started }));
}`;

async function probeNode(url: string, flags: string[]) {
  try {
    const { stdout } = await run(process.execPath, [...flags, '--input-type=module', '-e', nodeProbe, url], {
      timeout: 15_000, windowsHide: true,
    });
    return stdout.trim();
  } catch (error) {
    return `probe exited (${errorCode(error)})`;
  }
}

async function probeCurl(url: string, family: '4' | '6') {
  const format = 'HTTP %{http_code}; proxy CONNECT %{http_connect}; DNS %{time_namelookup}s; TCP %{time_connect}s; TLS %{time_appconnect}s; total %{time_total}s';
  try {
    const { stdout } = await run(isWindows ? 'curl.exe' : 'curl', [
      '-' + family, '--connect-timeout', '8', '--max-time', '12', '--silent',
      '--output', isWindows ? 'NUL' : '/dev/null', '--write-out', format, url,
    ], { timeout: 15_000, windowsHide: true });
    return stdout;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    return `curl exit ${errorCode(error)}${stdout ? ` · ${stdout.trim()}` : ''}`;
  }
}

function count(result: PromiseSettledResult<unknown[]>) {
  return result.status === 'fulfilled' ? result.value.length : errorCode(result.reason);
}

console.log('curl -4/-6 respect any configured proxy. With a proxy they measure its connection leg.');
for (const url of targets) {
  const { hostname } = new URL(url);
  const dns = Promise.allSettled([lookup(hostname, { all: true }), resolver.resolve4(hostname), resolver.resolve6(hostname)]);
  const [records, standard, ipv4first, curl4, curl6, proxy] = await Promise.all([
    dns, probeNode(url, []), probeNode(url, ['--dns-result-order=ipv4first']),
    probeCurl(url, '4'), probeCurl(url, '6'),
    has('HTTPS_PROXY') && process.allowedNodeEnvironmentFlags.has('--use-env-proxy')
      ? probeNode(url, ['--use-env-proxy']) : Promise.resolve('skipped (proxy variable or flag absent)'),
  ]);
  console.log(`\n${hostname} · OS lookup: ${count(records[0])}; A: ${count(records[1])}; AAAA: ${count(records[2])}`);
  console.log('  Node default:', standard);
  console.log('  Node IPv4-first:', ipv4first);
  console.log('  Node with environment proxy:', proxy);
  console.log('  curl IPv4:', curl4);
  console.log('  curl IPv6:', curl6);
}
