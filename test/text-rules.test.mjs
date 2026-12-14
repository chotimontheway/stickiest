// Text rules for everything we ship: no em or en dashes and no double hyphen as punctuation, no shortened
// addresses, CoinGecko attribution on every page that shows its data, and no key anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'cache', 'runs']);
function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const TEXT = /\.(mjs|js|json|html|css|txt|md|svg|example)$/;
const shipped = () => [
  ...['api', 'src', 'public', 'scripts', 'test', 'dist', 'data/boards', 'data/seals'].flatMap(d => walk(path.join(ROOT, d))),
  ...['README.md', 'package.json', 'vercel.json', '.vercelignore', '.env.example', '.gitignore', 'LICENSE'].map(f => path.join(ROOT, f)).filter(f => fs.existsSync(f)),
].filter(f => TEXT.test(f) || /LICENSE|\.(git|vercel)ignore$/.test(f));

const DASHES = new RegExp('[\u2013\u2014]');
// a double hyphen used as punctuation or a placeholder: surrounded by spaces, or standing alone as a value
const HH = '-'.repeat(2);
const DOUBLE_HYPHEN = new RegExp(String.raw`(^|[\s"'>(])` + HH + String.raw`([\s"'<).,]|$)`, 'm');
// CSS custom properties and CLI flags (a double hyphen right before a name) are code, not punctuation
const FLAG = new RegExp(HH + String.raw`[a-z][\w-]*`, 'gi');
const VERBATIM_LICENSE = /[\\/]fonts[\\/]OFL-[A-Za-z0-9]+\.txt$/;

test('no em dash, en dash or double hyphen punctuation in shipped text', () => {
  const bad = [];
  for (const f of shipped()) {
    const text = fs.readFileSync(f, 'utf8');
    if (DASHES.test(text)) bad.push(`${path.relative(ROOT, f)}: em or en dash`);
    const prose = text.replace(FLAG, '');
    // the vendored SIL Open Font License texts are third party legal text and must ship verbatim
    if (VERBATIM_LICENSE.test(f)) continue;
    if (DOUBLE_HYPHEN.test(prose)) bad.push(`${path.relative(ROOT, f)}: double hyphen as punctuation`);
  }
  assert.deepEqual(bad, []);
});

test('no shortened address anywhere (letters then an ellipsis)', () => {
  const rx = new RegExp(String.raw`[1-9A-HJ-NP-Za-km-z]{4,}(\.\.\.|` + String.fromCharCode(0x2026) + String.raw`)[1-9A-HJ-NP-Za-km-z]*`);
  const bad = [];
  for (const f of shipped()) {
    if (f.endsWith('text-rules.test.mjs')) continue;
    const text = fs.readFileSync(f, 'utf8');
    const m = rx.exec(text.replace(/\.\.\.[a-z]+/g, '')); // spread syntax in code is not an address
    if (m && /[0-9]/.test(m[0]) && m[0].length > 8) bad.push(`${path.relative(ROOT, f)}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test('every built HTML page and every data file names CoinGecko as its source', () => {
  const dist = path.join(ROOT, 'dist');
  for (const f of walk(dist).filter(f => f.endsWith('.html'))) {
    assert.match(fs.readFileSync(f, 'utf8'), /Data from CoinGecko/, path.relative(ROOT, f));
  }
  for (const f of walk(path.join(ROOT, 'data', 'boards')).filter(f => f.endsWith('.json'))) {
    const b = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(b.source.name, 'CoinGecko');
    assert.equal(b.source.url, 'https://www.coingecko.com');
  }
  for (const f of walk(path.join(dist, 'thread'))) assert.match(fs.readFileSync(f, 'utf8'), /Data from CoinGecko/);
});

test('no key value appears in any shipped or generated file', () => {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  const values = fs.readFileSync(envFile, 'utf8').split('\n')
    .map(l => /^(COINGECKO_API_KEY|HELIUS_API_KEY|SEAL_SECRET)=(.*)$/.exec(l.trim()))
    .filter(Boolean).map(m => m[2].trim().replace(/^["']|["']$/g, '')).filter(v => v.length >= 8);
  const files = [...shipped(), ...walk(path.join(ROOT, 'data', 'runs'))];
  const leaks = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    if (values.some(v => text.includes(v))) leaks.push(path.relative(ROOT, f)); // the value itself is never printed
  }
  assert.deepEqual(leaks, []);
  assert.match(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'), /^\.env$/m);
});

test('the README exists and names the setup, SITE_URL, the attribution and the signer address in full', () => {
  const f = path.join(ROOT, 'README.md');
  assert.ok(fs.existsSync(f), 'README.md is missing');
  const text = fs.readFileSync(f, 'utf8');
  for (const s of ['npm run setup', 'npm run report', 'npm run build', 'npm start', 'npm run seal', 'node scripts/verify.mjs', 'SITE_URL', 'Data from CoinGecko', '8822', '2ybWkr53nKbDwUeHcFFtZdyNkr3sdJRHPtLD4g71JRco']) assert.ok(text.includes(s), s);
  // no dash looking lines (markdown rules or table separators)
  assert.ok(!/^\s*\|?\s*-{3,}/m.test(text), 'a dash looking line');
});
