import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('page title, favicon and brand mark use the Prism identity', () => {
  const html = read('../index.html');
  assert.match(html, /<title>Prism — one market, many angles<\/title>/);
  assert.match(html, /name="description" content="Prism — one market, many angles\."/);

  const favicon = read('../public/favicon.svg');
  assert.match(favicon, /polygon points="169\.3,60 100,20 100,62"/);
  assert.doesNotMatch(favicon, /#863bff/);

  const app = read('../src/App.tsx');
  assert.match(app, /<PrismLogo \/>/);
  assert.doesNotMatch(app, /fuzzy<span>\.<\/span>/);
  assert.match(app, /Prism · one market, many angles · Virtual-credit demo/);
});

test('theme resolves before paint and follows the device until the user chooses', () => {
  const html = read('../index.html');
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /dataset\.theme = theme/);

  const mode = read('../src/ModeApp.tsx');
  assert.match(mode, /localStorage\.getItem\('prism-theme'\) \|\| localStorage\.getItem\('fuzzy-theme'\)/);
  assert.match(mode, /query\.addEventListener\('change', onChange\)/);
  assert.match(mode, /localStorage\.setItem\('prism-theme', next\)/);
  assert.match(mode, /<SunIcon \/>/);
  assert.match(mode, /<MoonIcon \/>/);
  assert.doesNotMatch(mode, /Light theme' \? 'Dark theme/);

  const css = read('../src/prism.css');
  assert.match(css, /\.funded-switch \.theme-toggle button\[aria-pressed='true'\]/);
});

test('logo carries soft-violet light and dark ramps and the assemble-spin-lockup sequence', () => {
  const css = read('../src/prism.css');
  for (const token of ['--prism-f0', '--prism-f5', '--prism-table']) {
    assert.match(css, new RegExp(`html\\[data-theme='light'\\][\\s\\S]*${token}`));
  }
  for (const animation of ['prism-beam', 'prism-facet', 'prism-spin', 'prism-rise']) {
    assert.match(css, new RegExp(`@keyframes ${animation}`));
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);

  const logo = read('../src/PrismLogo.tsx');
  assert.match(logo, /export function PrismBoot/);
  assert.match(logo, /BOOT_MS = 4400/);
  assert.match(logo, /prefers-reduced-motion: reduce/);
});

test('legacy on-chain identifiers and storage keys are preserved', () => {
  const idl = JSON.parse(read('../src/fuzzy_markets.json'));
  assert.equal(idl.address, '8Umy3kuE2HZsA699gLbfTZzowb3D9Z6u7Rk8Xrd3T5Jc');
  assert.equal(idl.metadata.name, 'fuzzy_markets');

  const manifest = read('../Cargo.toml');
  assert.match(manifest, /programs\/fuzzy-markets/);
  assert.match(read('../package.json'), /"name": "prism"/);
  assert.match(read('../src/demoStore.ts'), /fuzzy-demo-v1/);
  assert.match(read('../src/simStore.ts'), /fuzzy-sim-v1/);
  assert.match(read('../src/fuzzy.ts'), /export function runFuzzy/);
});
