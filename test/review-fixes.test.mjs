// Tests for the fixes made after the review of 2026-12-07: the growth headline and mover rules, the
// universe filter, small prices, the not ranked reason, the cache time base, the thread link, the
// Verify page verdict, the usage counters, the server headers and the build export check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assembleBoard, holderJump, oneWeekStep } from '../src/boards.mjs';
import { THRESHOLDS, computeMetrics } from '../src/metrics.mjs';
import { computeFlags, firstBlocking } from '../src/flags.mjs';
import { classifyCoin } from '../src/universe.mjs';
import { usd as usdText } from '../src/text.mjs';
import { usd, smallDecimal } from '../public/js/format.js';
import { buildThread } from '../src/thread.mjs';
import { sealVerdict } from '../public/js/verdict.js';
import { gapLabelSpot, chartModel, chartLayout } from '../public/js/chart.js';
import { createApp } from '../src/server.mjs';
import { canonicalJson } from '../public/canonical.js';
import { WEEK } from '../src/time.mjs';
import { ASOF, ROOT, fixtureBoard, tmpDir } from './helpers.mjs';

const weekly = (values, end = ASOF) => values.map((v, i) => [new Date(end - (values.length - 1 - i) * WEEK).toISOString(), v]);
const dailyPrices = (fn, days = 200) => Array.from({ length: days + 1 }, (_, i) => [ASOF - (days - i) * 86400e3, fn(i, days)]);
const meta = sym => ({ id: sym.toLowerCase(), mint: (sym + '1111111111111111111111111111111111111111').slice(0, 40), symbol: sym, name: sym, division: 'Meme', marketCap: 1 });
const crash = dailyPrices(i => (i < 150 ? 10 : 1));
const falling = dailyPrices((i, n) => 10 * (1 - (0.8 * i) / n));

// ---------- headline, growth board, mover ----------
test('a +71% holder week (the SID case) keeps a token off the growth board, the headline and the mover tile', () => {
  // SID, measured 2026-12-07: 1,392 then 1,391 then 2,384 holders; just under the 2x spike rule
  const sid = weekly([...Array.from({ length: 16 }, () => 1300), 1381, 1364, 1392, 1391, 2384]);
  const steady = weekly([...Array.from({ length: 16 }, () => 20000), 20500, 21000, 21600, 22200, 22900]);
  const board = assembleBoard([
    { meta: meta('SID'), holders: sid, prices: falling },
    { meta: meta('STEADY'), holders: steady, prices: falling },
    { meta: meta('KEPT'), holders: weekly(Array.from({ length: 21 }, () => 30000)), prices: crash },
  ], ASOF, THRESHOLDS);
  const sym = m => board.tokens[m].symbol;
  const sidMint = meta('SID').mint;
  assert.ok(holderJump(board.tokens[sidMint], ASOF));
  assert.ok(!board.boards.growth.includes(sidMint));
  const ex = board.boards.growthExcluded.find(x => x.mint === sidMint);
  assert.equal(ex.reason, 'jump');
  assert.match(ex.text, /1,391 to 2,384/);
  assert.deepEqual(board.boards.growth.map(sym), ['STEADY']);
  // STEADY grew 14.6% over 4 steady weeks with 22,900 holders: it may lead the headline
  assert.equal(board.headline.kind, 'growth');
  assert.equal(sym(board.headline.mint), 'STEADY');
  assert.equal(board.stats.biggestMover.symbol, 'STEADY');
});

test('the growth headline needs 10,000 holders and no single week making most of the gain', () => {
  // BOBO, measured 2026-12-07: 6,544 to 9,038 in one week (+38%), most of its +36% over 4 weeks
  const bobo = weekly([...Array.from({ length: 16 }, () => 6500), 6529, 6581, 6578, 6544, 9038, 8965].slice(-21));
  const small = weekly([...Array.from({ length: 16 }, () => 5000), 5200, 5450, 5700, 5950, 6200]);
  const board = assembleBoard([
    { meta: meta('BOBO'), holders: bobo, prices: falling },
    { meta: meta('SMALL'), holders: small, prices: falling },
    { meta: meta('KEPT'), holders: weekly(Array.from({ length: 21 }, () => 30000)), prices: crash },
  ], ASOF, THRESHOLDS);
  // both stay on the growth board (neither jumped 50% in a week)
  assert.equal(board.boards.growth.length, 2);
  assert.ok(oneWeekStep(board.tokens[meta('BOBO').mint], ASOF));
  assert.ok(!oneWeekStep(board.tokens[meta('SMALL').mint], ASOF));
  // but neither leads the headline: BOBO is one week's step, SMALL has under 10,000 holders, so the
  // headline is the number one that kept its spot
  assert.equal(board.headline.kind, 'leader');
  assert.equal(board.tokens[board.headline.mint].symbol, 'KEPT');
  assert.equal(board.stats.biggestMover, null);
});

// ---------- universe ----------
test('universe: leveraged, LP, strategy and reviewed wrappers are out; a governance RWA protocol stays in', () => {
  const c = (id, name, categories) => ({ id, name, asset_platform_id: 'solana', categories });
  assert.deepEqual(classifyCoin(c('hylo-leveraged-sol', 'Hylo Leveraged SOL', ['Solana Ecosystem', 'Leveraged Token'])), { keep: false, reason: 'excluded_category', detail: 'Leveraged Token' });
  assert.equal(classifyCoin(c('xhype-3', 'Hylo 3x Leveraged HYPE', ['Solana Ecosystem', 'Leveraged Token'])).keep, false);
  assert.equal(classifyCoin(c('jupiter-perpetuals-liquidity-provider-token', 'Jupiter Perpetuals Liquidity Provider Token', ['Decentralized Finance (DeFi)', 'LP Tokens', 'Solana Ecosystem'])).detail, 'LP Tokens');
  assert.equal(classifyCoin(c('payfi-strategy-token-usdc', 'PayFi Strategy Token USDC', ['Decentralized Finance (DeFi)', 'Solana Ecosystem'])).reason, 'excluded_wrapper');
  assert.equal(classifyCoin(c('gold-11', 'GOLD', ['Solana Ecosystem', 'Real World Assets (RWA)'])).reason, 'excluded_wrapper');
  // Parcl: Tokenized Real Estate, but also Governance, so it is a protocol token and stays in
  const prcl = classifyCoin(c('parcl', 'Parcl', ['Tokenized Real Estate', 'Decentralized Finance (DeFi)', 'Tokenized Assets', 'Derivatives', 'Solana Ecosystem', 'Real World Assets (RWA)', 'RWA Protocol', 'Governance']));
  assert.equal(prcl.keep, true);
  // RWA protocol tokens without a wrapper sign stay in (Collector Crypt), stablecoins stay out even with Governance
  assert.equal(classifyCoin(c('collector-crypt', 'Collector Crypt', ['Solana Ecosystem', 'Real World Assets (RWA)', 'RWA Protocol'])).keep, true);
  assert.equal(classifyCoin(c('x', 'X Dollar', ['Stablecoins', 'Governance'])).keep, false);
  // a meme about gold is not tokenized gold
  assert.equal(classifyCoin(c('stairway-to-gold', 'Stairway to gold', ['Solana Ecosystem', 'Meme', 'Commodities Meme'])).keep, true);
});

// ---------- prices ----------
test('prices under $0.000001 are plain decimals, never exponent notation', () => {
  assert.equal(usd(5.93e-10), '$0.000000000593');
  assert.equal(usd(1.62e-8), '$0.0000000162');
  assert.equal(usd(7.64461e-7), '$0.000000764');
  assert.equal(usd(0.5), '$0.5');
  assert.equal(usd(0.000405), '$0.000405');
  assert.equal(usd(12.5), '$12.50');
  assert.equal(usdText(5.93e-10), '$0.00000000059');
  assert.equal(usdText(0.0020), '$0.002');
  assert.equal(smallDecimal(0.0009996, 3), '0.001');
  for (const x of [1e-12, 3.3e-9, 4.5e-7]) assert.ok(!/e/i.test(usd(x)) && !/e/i.test(usdText(x)), String(x));
});

// ---------- not ranked reason and price time base ----------
test('a token listed days ago reads as too new, not as having no price', () => {
  // BLIP: 2 weekly holder points and only hourly prices (no 00:00 UTC point)
  const h = weekly([1757, 4563]);
  const p = Array.from({ length: 10 }, (_, i) => [ASOF - 3 * 86400e3 + i * 3600e3 + 1800e3, 0.0004]);
  const m = computeMetrics(h, p, ASOF);
  const { flags } = computeFlags(m, ASOF);
  const codes = flags.map(f => f.code);
  assert.ok(codes.includes('too_new') && codes.includes('no_price'));
  assert.equal(firstBlocking(flags), 'too_new');
  assert.match(flags.find(f => f.code === 'no_price').text, /00:00 UTC/);
});

test('a price now taken from an earlier day than the board date is flagged', () => {
  const h = weekly(Array.from({ length: 20 }, () => 10000));
  const p = dailyPrices(i => (i < 150 ? 10 : 1)).filter(x => x[0] !== ASOF); // the Monday price is missing
  const m = computeMetrics(h, p, ASOF);
  assert.equal(m.priceStale, true);
  assert.equal(m.priceNowAt, '2026-12-06');
  const f = computeFlags(m, ASOF).flags.find(x => x.code === 'price_stale');
  assert.match(f.text, /6 Dec 2026/);
  // with the Monday price there is no flag
  const ok = computeMetrics(h, dailyPrices(i => (i < 150 ? 10 : 1)), ASOF);
  assert.equal(ok.priceStale, false);
});

// ---------- thread ----------
test('the thread names no link without SITE_URL, and the site link with it', () => {
  const b = fixtureBoard();
  const plain = buildThread(b, {});
  assert.ok(!plain.join('\n').includes('localhost'));
  assert.ok(!/Full table:/.test(plain[plain.length - 1]));
  assert.match(plain[plain.length - 1], /Data from CoinGecko/);
  const withSite = buildThread(b, { siteUrl: 'https://stickiest.example' });
  assert.match(withSite[withSite.length - 1], /^Full table: https:\/\/stickiest\.example/);
});

// ---------- Verify page verdict ----------
test('Verify page: MATCH only from a confirmed chain read signed by the project signer', () => {
  const sha = 'a'.repeat(64), week = '2026-W50', signer = 'Sig1111111111111111111111111111111111111111';
  const memo = `stickiest/1 board ${week} sha256:${sha} prev:genesis`;
  const rec = { status: 'pending_mainnet', cluster: 'devnet', signature: 'x', memo, signer };
  const good = { ...rec, chain: { ok: true, memo, signer, slot: 5, err: null } };
  assert.equal(sealVerdict({ s: good, computed: sha, apiOk: true, week, address: signer }).kind, 'ok');
  assert.equal(sealVerdict({ s: good, computed: 'b'.repeat(64), apiOk: true, week, address: signer }).kind, 'bad');
  // the chain says no (wrong signer or failed transaction): never MATCH, and the reason is named
  const wrongSigner = { ...rec, chain: { ok: false, memo, signer: 'Other111111111111111111111111111111111111111', err: null } };
  const v1 = sealVerdict({ s: wrongSigner, computed: sha, apiOk: true, week, address: signer });
  assert.notEqual(v1.kind, 'ok'); assert.match(v1.note, /NOT the project signer/);
  const failed = { ...rec, chain: { ok: false, memo, signer, err: { InstructionError: [0, 'x'] } } };
  const v2 = sealVerdict({ s: failed, computed: sha, apiOk: true, week, address: signer });
  assert.notEqual(v2.kind, 'ok'); assert.match(v2.note, /FAILED/);
  // a chain read that could not happen, or a static host: the stored memo never gives MATCH
  const offline = { ...rec, chain: { ok: false, error: 'Could not reach Solana right now.' } };
  const v3 = sealVerdict({ s: offline, computed: sha, apiOk: true, week, address: signer });
  assert.equal(v3.kind, ''); assert.equal(v3.fromChain, false); assert.match(v3.text, /Not confirmed from Solana here/);
  const v4 = sealVerdict({ s: rec, computed: sha, apiOk: false, week, address: signer });
  assert.equal(v4.kind, ''); assert.equal(v4.memo, memo);
  // a chain signer that matches the record but not the published address does not count either
  const v5 = sealVerdict({ s: good, computed: sha, apiOk: true, week, address: 'Pub11111111111111111111111111111111111111111' });
  assert.notEqual(v5.kind, 'ok');
});

// ---------- chart gap label ----------
test('the gap label sits where neither line runs through its text box', () => {
  const tok = {
    symbol: 'G', holders: { peak: 1000, peakAt: '2026-11-09' }, price: { peak: 10, peakAt: '2026-11-09' },
    series: { t: ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'], h: [1000, 1100, 1300, 1500, 1730], p: [10, 7, 5, 3, 2.3] },
  };
  const m = chartModel(tok, { mode: 'window', from: 4 });
  for (const width of [340, 720]) {
    const L = chartLayout(m, { width, height: width < 520 ? 240 : 330 });
    const spot = gapLabelSpot(m, L, ['holders +73%', 'price -77%']);
    if (!spot) continue; // no room is allowed: then there is no label at all
    const w = 'holders +73%'.length * 7.4 + 8;
    const x0 = spot.anchor === 'start' ? spot.x : spot.anchor === 'end' ? spot.x - w : spot.x - w / 2;
    for (let k = 0; k <= 20; k++) {
      const xs = x0 + (w * k) / 20;
      const f = ((xs - L.margin.l) / L.plotW) * (m.n - 1), i = Math.floor(f), j = Math.min(m.n - 1, i + 1);
      const at = v => L.Y(v[i] + (v[j] - v[i]) * (f - i));
      for (const y of [at(m.hi), at(m.pi)]) assert.ok(y < spot.y - 18 || y > spot.y + 24, `line at x=${xs.toFixed(0)} crosses the label (width ${width})`);
    }
  }
});

// ---------- server ----------
async function withServer(opts, fn) {
  const server = http.createServer(createApp(opts));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise(r => server.close(r)); }
}
test('server: only a sealed board.json is immutable; derived week files stay short lived', async () => {
  const dir = tmpDir();
  const boardsDir = path.join(dir, 'boards'), sealsDir = path.join(dir, 'seals'), distDir = path.join(dir, 'dist');
  fs.mkdirSync(boardsDir); fs.mkdirSync(path.join(sealsDir, 'devnet'), { recursive: true }); fs.mkdirSync(path.join(distDir, 'data', '2026-W50'), { recursive: true });
  const text = canonicalJson(fixtureBoard());
  fs.writeFileSync(path.join(boardsDir, '2026-W50.json'), text);
  fs.writeFileSync(path.join(distDir, 'data', '2026-W50', 'board.json'), text);
  fs.writeFileSync(path.join(distDir, 'data', '2026-W50', 'table.json'), '{}');
  const sealFile = path.join(sealsDir, 'devnet', '2026-W50.json');
  const sealWith = sha256 => fs.writeFileSync(sealFile, JSON.stringify({ week: '2026-W50', cluster: 'devnet', status: 'confirmed', signature: 's', sha256 }));
  sealWith(crypto.createHash('sha256').update(text).digest('hex'));
  try {
    await withServer({ boardsDir, sealsDir, distDir, checker: async () => ({}), perMinute: 1000 }, async base => {
      const board = await fetch(`${base}/data/2026-W50/board.json`); await board.arrayBuffer();
      assert.match(board.headers.get('cache-control'), /immutable/);
      const table = await fetch(`${base}/data/2026-W50/table.json`); await table.arrayBuffer();
      assert.equal(table.headers.get('cache-control'), 'public, max-age=300');
      const sum = await fetch(`${base}/api/boards/2026-W50`); await sum.arrayBuffer();
      assert.equal(sum.headers.get('cache-control'), 'public, max-age=300');
      const raw = await fetch(`${base}/api/boards/2026-W50/raw`); await raw.arrayBuffer();
      assert.match(raw.headers.get('cache-control'), /immutable/);
      // a seal of an earlier build (the board was rebuilt after it) does not make the new bytes immutable
      sealWith('0'.repeat(64));
      const rebuilt = await fetch(`${base}/data/2026-W50/board.json`); await rebuilt.arrayBuffer();
      assert.equal(rebuilt.headers.get('cache-control'), 'public, max-age=300');
      const rawRebuilt = await fetch(`${base}/api/boards/2026-W50/raw`); await rawRebuilt.arrayBuffer();
      assert.doesNotMatch(rawRebuilt.headers.get('cache-control'), /immutable/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('server: a file that disappears between stat and open does not crash the process', async () => {
  const dir = tmpDir();
  const distDir = path.join(dir, 'dist'); fs.mkdirSync(distDir);
  const boardsDir = path.join(dir, 'boards'); fs.mkdirSync(boardsDir);
  const file = path.join(distDir, 'gone.txt');
  fs.writeFileSync(file, 'x'.repeat(10));
  const realStat = fs.statSync;
  // remove the file right after the server's stat, as a concurrent rebuild would
  fs.statSync = (p, ...a) => { const st = realStat(p, ...a); if (p === file) fs.rmSync(file); return st; };
  try {
    await withServer({ boardsDir, sealsDir: dir, distDir, checker: async () => ({}), perMinute: 1000 }, async base => {
      await fetch(`${base}/gone.txt`).then(r => r.arrayBuffer()).catch(() => null);
      fs.statSync = realStat;
      const h = await fetch(`${base}/healthz`);
      assert.equal(h.status, 200);
    });
  } finally { fs.statSync = realStat; fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- usage counters across processes ----------
test('usage counters: two processes counting at once never erase each other', () => {
  const dir = tmpDir();
  const env = { ...process.env, STICKIEST_DATA_DIR: dir, STICKIEST_NO_ENV: '1' };
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ month: new Date().toISOString().slice(0, 7), cg: 0, rpc: 0, projectCg: 336 }));
  const util = JSON.stringify(new URL('../src/util.mjs', import.meta.url).href);
  // process A (the server role) loads its counters, then process B (a report) adds 750 CoinGecko calls,
  // then A counts an RPC read and flushes
  const b = `const u = await import(${util}); u.addUsage('cg', 750); u.flushUsage(); process.exit(0);`;
  const a = `const u = await import(${util}); const { execFileSync } = await import('node:child_process');
    u.addUsage('rpc'); u.flushUsage(); u.getUsage();
    execFileSync(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(b)}], { env: process.env });
    u.addUsage('rpc'); u.flushUsage(); process.exit(0);`;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', a], { env });
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8'));
    assert.equal(disk.projectCg, 336 + 750);
    assert.equal(disk.cg, 750);
    assert.equal(disk.rpc, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- cache time base ----------
test('a weekly series answer without the asOf point is reused only while it is young', async () => {
  const dir = tmpDir();
  const env = { ...process.env, STICKIEST_DATA_DIR: dir, STICKIEST_NO_ENV: '1', COINGECKO_API_KEY: '' };
  const cgUrl = JSON.stringify(new URL('../src/coingecko.mjs', import.meta.url).href);
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
    const cg = await import(${cgUrl});
    const asOf = '2026-12-07';
    const write = (p, body, ageH) => {
      const key = p + '|' + asOf;
      const f = path.join(process.env.STICKIEST_DATA_DIR, 'cache', 'cg', crypto.createHash('sha1').update(key).digest('hex') + '.json');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ key, fetchedAt: new Date(Date.now() - ageH * 3600e3).toISOString(), body }));
    };
    const mon = Date.parse('2026-12-07T00:00:00Z');
    const p1 = cg.paths.prices('a'), p2 = cg.paths.prices('b'), p3 = cg.paths.prices('c');
    write(p1, { prices: [[mon - 86400e3, 1]] }, 12);          // old and missing the Monday point
    write(p2, { prices: [[mon - 86400e3, 1]] }, 1);           // young and missing it
    write(p3, { prices: [[mon - 86400e3, 1], [mon, 1]] }, 500); // complete: kept forever
    const c = id => cg.isCached(cg.paths.prices(id), { asOf, complete: cg.seriesComplete.prices(asOf) });
    console.log(JSON.stringify([c('a'), c('b'), c('c')]));`;
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { env }).toString().trim();
    assert.deepEqual(JSON.parse(out), [false, true, true]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- built site ----------
test('the built site carries no localhost links when SITE_URL is unset', () => {
  const dist = path.join(ROOT, 'dist');
  const files = ['index.html', 'embed/top10.html', 'method/index.html', 'weeks/index.html'].map(f => path.join(dist, f)).filter(f => fs.existsSync(f));
  if (!files.length) return; // not built in this checkout
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes('localhost'), path.relative(ROOT, f));
  const threads = fs.existsSync(path.join(dist, 'thread')) ? fs.readdirSync(path.join(dist, 'thread')) : [];
  for (const t of threads) assert.ok(!fs.readFileSync(path.join(dist, 'thread', t), 'utf8').includes('localhost'), t);
});

test('build re-exports a week whose published board.json no longer matches the board file', () => {
  const dir = tmpDir();
  const data = path.join(dir, 'data'), dist = path.join(dir, 'dist');
  fs.mkdirSync(path.join(data, 'boards'), { recursive: true });
  const board = fixtureBoard();
  // a tracked token without holder history: listed under its own reason, with no link to a missing page
  const noho = 'NoHo1111111111111111111111111111111111111';
  board.notRanked.push({ mint: noho, coinId: 'noho', symbol: 'NOHO', name: 'No Holders', reason: 'no_holder_data', text: 'CoinGecko has no holder history for this mint.' });
  fs.writeFileSync(path.join(data, 'boards', '2026-W50.json'), canonicalJson(board));
  // an old published copy with a different builtAt
  fs.mkdirSync(path.join(dist, 'data', '2026-W50'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'data', '2026-W50', 'board.json'), canonicalJson({ ...board, builtAt: '2026-12-07T15:00:00Z' }));
  const env = { ...process.env, STICKIEST_DATA_DIR: data, STICKIEST_DIST_DIR: dist, STICKIEST_NO_ENV: '1', SITE_URL: '' };
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'src', 'build.mjs'), '--no-cards'], { env, stdio: 'pipe' });
    const published = fs.readFileSync(path.join(dist, 'data', '2026-W50', 'board.json'), 'utf8');
    assert.equal(published, canonicalJson(board));
    const verify = fs.readFileSync(path.join(dist, 'verify', 'index.html'), 'utf8');
    const sha = (verify.match(/data-built>([0-9a-f]{64})</) || [])[1];
    assert.equal(sha, crypto.createHash('sha256').update(published).digest('hex'));
    const home = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    assert.match(home, /Not ranked: no holder history/);
    assert.match(home, /NOHO/);
    assert.ok(!home.includes(`/t/${noho}/`), 'no link to a token page that does not exist');
    assert.ok(!home.includes('localhost'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- seal CLI preview and approval ----------
test('seal CLI: shows the memo, signer and maximum fee first; mainnet needs --yes outside a terminal', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'boards'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'boards', '2026-W50.json'), canonicalJson(fixtureBoard()));
  // a fixed test key (the same one test/seal.test.mjs uses); nothing is ever sent in this test
  const env = { ...process.env, STICKIEST_DATA_DIR: dir, STICKIEST_DIST_DIR: path.join(dir, 'dist'), STICKIEST_NO_ENV: '1', SEAL_RPC_URL: 'http://127.0.0.1:9', SEAL_SECRET: '2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6iuCXagjUCKEQF21awZnUGxmwD4m9vGXuC3qieHXJQHAcT' };
  const run = args => { try { return { code: 0, out: execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'seal.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString() }; } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; } };
  try {
    const dry = run(['2026-W50', '--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.out, /Memo {6}stickiest\/1 board 2026-W50 sha256:[0-9a-f]{64} prev:genesis/);
    assert.match(dry.out, /Max fee {3}37,000 lamports/);
    assert.match(dry.out, /Signer {4}[1-9A-HJ-NP-Za-km-z]{32,44}/);
    assert.ok(!dry.out.includes(env.SEAL_SECRET));
    const main = run(['2026-W50', '--cluster', 'mainnet-beta']);
    assert.equal(main.code, 1);
    assert.match(main.out, /run again with --yes/);
    assert.match(main.out, /Not sent/);
    assert.ok(!fs.existsSync(path.join(dir, 'seals', 'mainnet-beta', '2026-W50.json')), 'no seal record may be written');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- setup-env keeps other settings ----------
test('npm run setup replaces only the two key lines and keeps every other setting', () => {
  const dir = tmpDir();
  const src = path.join(dir, 'source.env'), target = path.join(dir, 'target.env');
  fs.writeFileSync(src, 'COINGECKO_API_KEY=cg-test-value\nHELIUS_API_KEY=helius-test-value\nOTHER=x\n');
  fs.writeFileSync(target, '# mine\nSITE_URL=https://example.org\nAPI_PER_MINUTE=60\nCOINGECKO_API_KEY=old\nSEAL_SECRET=keepme\n');
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'setup-env.mjs'), '--from', src], { env: { ...process.env, STICKIEST_ENV_FILE: target } }).toString();
    assert.match(out, /wrote \.env \(2 keys\)/);
    assert.ok(!out.includes('test-value'));
    const t = fs.readFileSync(target, 'utf8');
    for (const line of ['# mine', 'SITE_URL=https://example.org', 'API_PER_MINUTE=60', 'COINGECKO_API_KEY=cg-test-value', 'HELIUS_API_KEY=helius-test-value', 'SEAL_SECRET=keepme', 'PORT=8822']) assert.ok(t.split('\n').includes(line), line);
    assert.ok(!t.includes('COINGECKO_API_KEY=old'));
    assert.ok(!t.includes('OTHER=x'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
