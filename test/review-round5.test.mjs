// Fixes from the review of 2026-12-14 (round 5): price glitches that last more than one day, the window
// start after a zero holder point, division matching on venue and index categories, the other chains
// flag, the price history that starts long before a mint's holder data, share card text that is never
// cut inside a clause, the headline when the crowd peaked after the price high, shared seal reads, a
// pending seal of another build, the ASCII minus, and league map taps on a touch screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeMetrics, priceSeriesWithOutliers, THRESHOLDS } from '../src/metrics.mjs';
import { computeFlags, isEligible } from '../src/flags.mjs';
import { buildToken } from '../src/boards.mjs';
import { divisionOf, otherChainsOf, refreshUniverseTokens, mintMap } from '../src/universe.mjs';
import { wrap, fitText, dropLastPart, OG_HEAD_FITS } from '../src/cards.mjs';
import { headlineText } from '../src/text.mjs';
import { sealBoard, createSealChecker, boardHash, readSeal } from '../src/seal.mjs';
import { minus, signedPct, FLAG_LABEL, ROW_FLAGS } from '../public/js/format.js';
import { scatterSVG, mountScatter } from '../public/js/scatter.js';
import { ASOF, fakeChain, fixtureBoard, tmpDir } from './helpers.mjs';

const DAY = 864e5, WEEK = 7 * DAY;
const iso = t => new Date(t).toISOString().replace('.000Z', 'Z');
const weekly = (values, end = ASOF) => values.map((v, i) => [iso(end - (values.length - 1 - i) * WEEK), v]);
const day = s => Date.parse(s + 'T00:00:00Z');
const dayOf = t => new Date(t).toISOString().slice(0, 10);

// ---------- price glitches of more than one day ----------
// the catwifmask (MASK) answer of November 2026: real prices near $0.0009, glitches on 11-13, 11-15, 11-16
const MASK = { '2026-11-08': 0.000976, '2026-11-09': 0.000934, '2026-11-10': 0.000945, '2026-11-11': 0.000907, '2026-11-12': 0.000923, '2026-11-13': 0.0124660, '2026-11-14': 0.000948, '2026-11-15': 0.0232926, '2026-11-16': 0.0244372, '2026-11-17': 0.000884, '2026-11-18': 0.000907, '2026-11-19': 0.000860, '2026-11-20': 0.000836 };
function maskPrices() {
  const out = [];
  for (let t = day('2026-10-01'); t <= ASOF; t += DAY) out.push([t, MASK[dayOf(t)] ?? 0.0009 + 0.00002 * Math.sin(t / DAY)]);
  return out;
}

test('a glitch of two days in a row is dropped and the real day between two glitches is kept (MASK)', () => {
  const { P, outliers } = priceSeriesWithOutliers(maskPrices(), ASOF, THRESHOLDS);
  assert.deepEqual(outliers.map(o => dayOf(o.t)), ['2026-11-13', '2026-11-15', '2026-11-16']);
  assert.ok(P.some(p => dayOf(p.t) === '2026-11-14' && p.v === 0.000948), 'the real $0.000948 of 14 Nov stays');
  assert.ok(Math.max(...P.map(p => p.v)) < 0.0011);
  const run = outliers.find(o => dayOf(o.t) === '2026-11-15');
  assert.equal(run.run, 2);
  assert.equal(run.before, 0.000948);
  assert.equal(run.after, 0.000884);
  // the flag names the run and never calls the real price a glitch
  const h = weekly(Array.from({ length: 30 }, () => 5000));
  const f = computeFlags(computeMetrics(h, maskPrices(), ASOF), ASOF).flags.find(x => x.code === 'price_outlier');
  assert.equal(f.count, 3);
  assert.deepEqual(f.points.map(p => p.at), ['2026-11-13', '2026-11-15', '2026-11-16']);
  assert.match(f.text, /one of 2 such days in a row, \d+\.\dx above both the day before them, \$0\.000948, and the day after, \$0\.000884/);
});

test('a real price top over several days and a real crash are never taken for glitches', () => {
  const top = [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.4, 0.8, 1.0, 0.7, 0.4, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
  const p1 = top.map((v, i) => [ASOF - (top.length - 1 - i) * DAY, v]);
  const r1 = priceSeriesWithOutliers(p1, ASOF, THRESHOLDS);
  assert.equal(r1.outliers.length, 0);
  assert.equal(Math.max(...r1.P.map(p => p.v)), 1.0);
  const rug = [1, 1, 1, 1, 1, 1, 1, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01];
  const r2 = priceSeriesWithOutliers(rug.map((v, i) => [ASOF - (rug.length - 1 - i) * DAY, v]), ASOF, THRESHOLDS);
  assert.equal(r2.outliers.length, 0);
  // a one day glitch is still dropped, as before
  const one = Array.from({ length: 21 }, (_, i) => [ASOF - (20 - i) * DAY, i === 10 ? 6.6 : 0.002]);
  assert.deepEqual(priceSeriesWithOutliers(one, ASOF, THRESHOLDS).outliers.map(o => o.run), [1]);
});

// ---------- window start after a zero holder point (VERSE) ----------
test('the window starts the day after a zero weekly point just before the first 100 holder point (VERSE)', () => {
  // VERSE: 0 holders on 2025-06-09, 4,111 on 2025-06-16; daily prices $0.911 on 06-09, $0.721 on 06-10
  const first = day('2025-06-16');
  const n = Math.round((ASOF - first) / WEEK) + 1;
  const h = [[iso(day('2025-06-09')), 0], ...Array.from({ length: n }, (_, i) => [iso(first + i * WEEK), 4111 + i])];
  const p = [];
  for (let t = day('2025-06-09'); t <= ASOF; t += DAY) {
    const d = dayOf(t);
    p.push([t, d === '2025-06-09' ? 0.911 : d === '2025-06-10' ? 0.721 : d === '2025-06-11' ? 0.411 : 0.3]);
  }
  const m = computeMetrics(h, p, ASOF);
  assert.equal(m.liveIdx, 0, 'the zero point is missing for every holder number');
  assert.equal(m.price.windowStart, '2025-06-10');
  assert.equal(m.price.peak, 0.721);
  assert.equal(m.price.peakAt, '2025-06-10');
});

// ---------- divisions ----------
test('divisions skip launchpad, IDO, index, portfolio and ecosystem categories (HNT, GMT, 2Z, PIPE, BMT)', () => {
  const HNT = ['Communication', 'Internet of Things (IOT)', 'Smart Contract Platform', 'Solana Ecosystem', 'DePIN', 'Multicoin Capital Portfolio', 'Proof of Stake (PoS)', 'Alameda Research Portfolio', 'Made in USA', 'Coinbase 50 Index'];
  const GMT = ['Gaming (GameFi)', 'NFT', 'BNB Chain Ecosystem', 'Solana Ecosystem', 'Play To Earn', 'Move To Earn', 'Binance Launchpad', 'Gaming Governance Token', 'Sports Games'];
  const TWOZ = ['Infrastructure', 'Solana Ecosystem', 'Binance Alpha Spotlight', 'CoinList Launchpad'];
  const PIPE = ['Storage', 'Solana Ecosystem', 'DePIN', 'Binance Alpha Spotlight', 'CoinList Launchpad'];
  const BMT = ['Analytics', 'BNB Chain Ecosystem', 'Solana Ecosystem', 'Binance HODLer Airdrops', 'Binance Wallet IDO', 'InfoFi'];
  const MPLX = ['Gaming (GameFi)', 'NFT', 'BNB Chain Ecosystem', 'Solana Ecosystem', 'Launchpad', 'Animoca Brands Portfolio'];
  assert.equal(divisionOf(HNT), 'Infrastructure');
  assert.equal(divisionOf(GMT), 'Gaming and NFT');
  assert.equal(divisionOf(TWOZ), 'Infrastructure');
  assert.equal(divisionOf(PIPE), 'Infrastructure');
  assert.equal(divisionOf(BMT), 'Other');
  assert.equal(divisionOf(MPLX), 'Gaming and NFT', 'a launchpad protocol token is DeFi only when nothing else matches');
  // still right: real DeFi, a launchpad protocol's own token, memes, AI and wallets
  assert.equal(divisionOf(['Decentralized Exchange (DEX)', 'Exchange-based Tokens', 'Solana Ecosystem', 'Launchpad', 'GMCI DeFi Index']), 'DeFi');
  assert.equal(divisionOf(['Solana Ecosystem', 'Launchpad']), 'DeFi');
  assert.equal(divisionOf(['Meme', 'Solana Meme', 'Pump.fun Ecosystem']), 'Meme');
  assert.equal(divisionOf(['Artificial Intelligence (AI)', 'AI Agent Launchpad']), 'AI');
  assert.equal(divisionOf(['Exchange-based Tokens', 'Centralized Exchange (CEX) Token', 'Solana Ecosystem', 'Wallets']), 'Infrastructure');
  assert.equal(divisionOf(['Solana Ecosystem', 'Coinbase 50 Index']), 'Other', '"Index" is not "dex"');
});

// ---------- other chains ----------
test('a coin that also lives on other chains gets the "Solana holders only" flag and stays ranked (ELIZAOS)', () => {
  const platforms = { solana: 'DuMbhu7mvQvqQHGcnikDgb4XegXJRyhUBfdU22uELiZA', ethereum: '0xea17df5cf6d172224892b5477a16acb111182478', base: '0xea17df5cf6d172224892b5477a16acb111182478', 'binance-smart-chain': '0xea17df5cf6d172224892b5477a16acb111182478', polygon: '' };
  assert.deepEqual(otherChainsOf(platforms), ['base', 'binance-smart-chain', 'ethereum']);
  assert.deepEqual(mintMap([{ id: 'elizaos', symbol: 'elizaos', name: 'ElizaOS', platforms }]).get('elizaos').otherChains, ['base', 'binance-smart-chain', 'ethereum']);
  const h = weekly(Array.from({ length: 30 }, (_, i) => 3000 + i * 100));
  const p = Array.from({ length: 220 }, (_, i) => [ASOF - (219 - i) * DAY, i < 20 ? 1 : 0.05]);
  const meta = { id: 'elizaos', mint: platforms.solana, symbol: 'ELIZAOS', name: 'ElizaOS', division: 'AI', otherChains: otherChainsOf(platforms) };
  const { token } = buildToken(meta, h, p, ASOF);
  const f = token.flags.find(x => x.code === 'other_chains');
  assert.ok(f);
  assert.equal(f.text, 'Holder counts are for the Solana token only; this coin also exists on Base, BNB Chain and Ethereum, and holders there are not counted.');
  assert.ok(token.eligible, 'information only: not a blocking flag');
  assert.ok(ROW_FLAGS.includes('other_chains') && FLAG_LABEL.other_chains === 'Solana holders only');
  assert.ok(!buildToken({ ...meta, otherChains: [] }, h, p, ASOF).token.flags.some(x => x.code === 'other_chains'));
});

test('a saved universe gets categories, division and other chains from the cache when its week is rebuilt', () => {
  const tokens = [{ id: 'helium', division: 'DeFi' }, { id: 'nocache', division: 'Meme' }];
  const n = refreshUniverseTokens(tokens, {
    categoriesOf: id => (id === 'helium' ? ['DePIN', 'Coinbase 50 Index'] : null),
    platformsOf: id => (id === 'helium' ? { solana: 'x', ethereum: '0x1' } : null),
  });
  assert.equal(n, 1);
  assert.equal(tokens[0].division, 'Infrastructure');
  assert.deepEqual(tokens[0].otherChains, ['ethereum']);
  assert.deepEqual(tokens[1], { id: 'nocache', division: 'Meme' }, 'nothing cached: left as saved');
});

// ---------- price history long before the mint's holder data (BELIEVE) ----------
test('prices that start long before this mint\'s holder data get a flag (BELIEVE moved to a new mint)', () => {
  const first = day('2025-10-13');
  const n = Math.round((ASOF - first) / WEEK) + 1;
  const h = Array.from({ length: n }, (_, i) => [iso(first + i * WEEK), i === 0 ? 7 : 1765 + i * 50]);
  const p = [];
  for (let t = day('2025-01-24'); t <= ASOF; t += DAY) p.push([t, t < first ? 0.166 : 0.05]);
  const m = computeMetrics(h, p, ASOF);
  const f = computeFlags(m, ASOF).flags.find(x => x.code === 'price_before_holders');
  assert.ok(f);
  assert.equal(f.priceFrom, '2025-01-24');
  assert.equal(f.holdersFrom, '2025-10-13');
  assert.match(f.text, /start on 24 Jan 2025, 262 days before the holder data of this mint \(13 Oct 2025\)/);
  assert.ok(m.price.peak < 0.166, 'the earlier prices are not in the window');
  assert.ok(isEligible(computeFlags(m, ASOF).flags));
  // a token whose holder data starts with its prices has no such flag
  const p2 = p.filter(([t]) => t >= first);
  assert.ok(!computeFlags(computeMetrics(h, p2, ASOF), ASOF).flags.some(x => x.code === 'price_before_holders'));
});

// ---------- share card text ----------
test('card text is never cut inside a clause; the og headline fits whole at a smaller size', () => {
  const head = 'OOB keeps the top spot: 98.7% of its holder peak still holding, price 99.6% below its high since 12 Nov 2025.';
  // at 26 characters a line this needs 5 lines: the old wrap kept 4 and printed "...since 12."
  const four = wrap(head, 26, 4);
  assert.ok(four.length <= 4);
  assert.ok(!/since 12\.$/.test(four.at(-1)));
  assert.match(four.join(' '), /^OOB keeps the top spot: 98\.7% of its holder peak still holding\.$/);
  const fit = fitText(head, OG_HEAD_FITS, 348);
  assert.equal(fit.lines.join(' '), head);
  assert.ok(fit.lines.length * fit.lh <= 348);
  const longer = headlineText.leader({ symbol: 'OOB', holders: { retention: 0.9871, peakAt: '2026-11-09' }, price: { drawdown: 0.9962, peakAt: '2025-11-12', windowStart: '2025-11-12' } });
  assert.equal(fitText(longer, OG_HEAD_FITS, 348).lines.join(' '), longer);
  assert.equal(dropLastPart('One. Two, three.'), 'One.');
  assert.equal(dropLastPart('One, two.'), 'One.');
  assert.equal(dropLastPart('One.'), null);
});

test('the headline says so when the crowd peaked after the price high', () => {
  const later = { symbol: 'OOB', holders: { retention: 0.9871, peakAt: '2026-11-09' }, price: { drawdown: 0.9962, peakAt: '2025-11-12', windowStart: '2025-11-12' } };
  assert.equal(headlineText.leader(later), 'OOB keeps the top spot: its crowd peaked after the price high and 98.7% of that peak still holds, price 99.6% below its high since 12 Nov 2025.');
  const before = { symbol: 'TRUMP', holders: { retention: 0.8488, peakAt: '2025-01-20' }, price: { drawdown: 0.9834, peakAt: '2025-01-22', windowStart: '2025-01-18' } };
  assert.equal(headlineText.new_leader(before), 'TRUMP takes top spot: 84.9% of its holder peak still holding, price 98.3% below its high since 18 Jan 2025.');
});

// ---------- seal reads and pending seals ----------
test('two seal checks at the same time share one chain read and both see the match', async () => {
  const dir = tmpDir();
  try {
    const chain = fakeChain();
    const board = fixtureBoard();
    await sealBoard({ week: '2026-W50', board, cluster: 'devnet', secret: SECRET, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    let reads = 0;
    const slow = async (method, params) => { if (method === 'getTransaction') { reads++; await new Promise(r => setTimeout(r, 150)); } return chain.rpc(method, params); };
    const check = createSealChecker({ dir, rpcFor: () => slow });
    const [a, b] = await Promise.all([check('2026-W50', boardHash(board)), check('2026-W50', boardHash(board))]);
    assert.equal(a.memoMatches, true);
    assert.equal(b.memoMatches, true);
    assert.equal(b.chain.ok, true);
    assert.equal(reads, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a pending seal of an earlier build is settled first: recorded and chained if it landed, refused if unknown', async () => {
  const dir = tmpDir();
  try {
    const chain = fakeChain();
    const boardA = fixtureBoard();
    const recA = await sealBoard({ week: '2026-W50', board: boardA, cluster: 'devnet', secret: SECRET, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    // the run stopped before it saw the confirmation: the record on disk is still pending
    const file = path.join(dir, 'devnet', '2026-W50.json');
    fs.writeFileSync(file, JSON.stringify({ ...recA, status: 'pending', lastValidBlockHeight: 10_000 }));
    const boardB = JSON.parse(JSON.stringify(boardA));
    boardB.tokens[boardB.boards.overall[0]].holders.now += 1;
    const recB = await sealBoard({ week: '2026-W50', board: boardB, cluster: 'devnet', secret: SECRET, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    assert.equal(recB.status, 'confirmed');
    assert.equal(recB.sha256, boardHash(boardB));
    assert.equal(recB.prev, recA.signature, 'the new seal points at the landed seal of the earlier build');
    assert.deepEqual(recB.history.map(x => x.signature), [recA.signature]);
    // an unknown pending transaction that has not expired: nothing new is signed or sent
    fs.writeFileSync(file, JSON.stringify({ ...recB, status: 'pending', signature: 'unknownsig', lastValidBlockHeight: 10_000 }));
    const sends = chain.calls.filter(c => c === 'sendTransaction').length;
    const boardC = JSON.parse(JSON.stringify(boardB));
    boardC.tokens[boardC.boards.overall[0]].holders.now += 1;
    await assert.rejects(sealBoard({ week: '2026-W50', board: boardC, cluster: 'devnet', secret: SECRET, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {}, confirmMs: 0 }), /unknownsig, for another build of the board\) is not settled yet/);
    assert.equal(chain.calls.filter(c => c === 'sendTransaction').length, sends);
    assert.equal(readSeal('devnet', '2026-W50', dir).signature, 'unknownsig');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- minus sign ----------
test('negative numbers use the ASCII hyphen, never U+2212', () => {
  assert.equal(minus(signedPct(-0.1383)), '-14%');
  assert.ok(!minus('-5').includes('−'));
});

// ---------- league map on a touch screen ----------
test('league map: a tap shows the dot and a second tap opens it; a mouse click opens it at once', () => {
  const points = [
    { m: 'AAAA1111', s: 'AAA', u: 'AAA', n: 'Token A', r: 0.98, d: 0.99, sc: 97, pos: 1, tied: false, hl: true, dy: 0 },
    { m: 'BBBB2222', s: 'BBB', u: 'BBB', n: 'Token B', r: 0.5, d: 0.7, sc: 35, pos: 2, tied: false, hl: false, dy: 0 },
    { m: 'CCCC3333', s: 'CCC', u: 'CCC', n: 'Token C', r: 0.7, d: 0.9, sc: 63, pos: 3, tied: false, hl: false, dy: 0 },
  ];
  const handlers = {};
  const focus = { setAttribute() {} };
  const plot = {
    clientWidth: 720, offsetLeft: 0, offsetTop: 0, innerHTML: '', tabIndex: -1,
    addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); },
    querySelector: s => (s === 'svg' ? { querySelector: () => focus } : focus),
    getBoundingClientRect: () => ({ left: 0, top: 0 }), setAttribute() {},
  };
  const tip = { hidden: true, style: {}, offsetWidth: 120, kids: [], replaceChildren() { this.kids = []; }, append(...k) { this.kids.push(...k); } };
  const root = { querySelector: s => (s === '.chart-plot' ? plot : tip) };
  const saved = { ResizeObserver: globalThis.ResizeObserver, document: globalThis.document, location: globalThis.location };
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.document = { createElement: () => ({ className: '', textContent: '', append() {} }) };
  globalThis.location = { href: '' };
  try {
    mountScatter(root, points, {});
    const L = scatterSVG(points, { width: 720, height: 440 }).layout;
    const at = { clientX: L.X(points[0].d), clientY: L.Yc(points[0].r) };
    const fire = (type, e = {}) => (handlers[type] || []).forEach(f => f({ preventDefault() {}, ...e }));
    // first tap: tooltip shown, nothing opened, even with the pointerleave a touch fires after pointerup
    fire('pointerdown', { pointerType: 'touch', ...at });
    fire('pointerleave', { pointerType: 'touch' });
    fire('click', at);
    assert.equal(tip.hidden, false);
    assert.equal(globalThis.location.href, '');
    assert.ok(tip.kids.some(k => /Tap the dot again/.test(k.textContent)));
    // second tap on the same dot opens its page
    fire('pointerdown', { pointerType: 'touch', ...at });
    fire('pointerleave', { pointerType: 'touch' });
    fire('click', at);
    assert.equal(globalThis.location.href, '/t/AAAA1111/');
    // a mouse: hover then click opens at once
    globalThis.location.href = '';
    const b = { clientX: L.X(points[1].d), clientY: L.Yc(points[1].r) };
    fire('pointerdown', { pointerType: 'mouse', ...b });
    fire('pointermove', { pointerType: 'mouse', ...b });
    fire('click', b);
    assert.equal(globalThis.location.href, '/t/BBBB2222/');
    // a mouse leaving the map hides the tooltip
    fire('pointerleave', { pointerType: 'mouse' });
    assert.equal(tip.hidden, true);
  } finally { Object.assign(globalThis, saved); }
});

const SECRET = '2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6iuCXagjUCKEQF21awZnUGxmwD4m9vGXuC3qieHXJQHAcT';
