import test from 'node:test';
import assert from 'node:assert/strict';
import { mintMap, selectCandidates, classifyCoin, divisionOf, fetchCategory, buildUniverse, RULES } from '../src/universe.mjs';
import { paths } from '../src/coingecko.mjs';
import { fixture } from './helpers.mjs';

const list = fixture('coins-list.excerpt.json').body;
const coin = id => fixture(`coin.${id}.json`).body;

test('mint map: Solana mints with the home chain from the first platform key', () => {
  const m = mintMap(list);
  assert.equal(m.get('official-trump').mint, '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN');
  assert.equal(m.get('official-trump').native, true);
  assert.equal(m.get('chainlink').native, false, 'LINK on Solana is a Wormhole mint; its first platform is ethereum');
  assert.equal(m.get('render-token').native, false);
});

test('candidates: bridged coins, small caps and thin volume are dropped; duplicates keep the larger cap', () => {
  const m = mintMap(list);
  const rows = [
    { id: 'official-trump', market_cap: 228443439, total_volume: 81525623 },
    { id: 'chainlink', market_cap: 9e9, total_volume: 1e8 },
    { id: 'bonk', market_cap: 200000, total_volume: 1e6 },
    { id: 'dogwifcoin', market_cap: 1e8, total_volume: 4000 },
    { id: 'raydium', market_cap: 3e8, total_volume: 1e7 },
  ];
  // a second coin claiming TRUMP's mint
  m.set('fake-trump', { mint: m.get('official-trump').mint, native: true });
  rows.push({ id: 'fake-trump', market_cap: 1e6, total_volume: 1e6 });
  const r = selectCandidates({ a: rows }, m);
  assert.deepEqual(r.candidates.map(c => c.id).sort(), ['official-trump', 'raydium']);
  assert.deepEqual(r.duplicates, [{ mint: m.get('official-trump').mint, kept: 'official-trump', dropped: 'fake-trump' }]);
  assert.equal(r.steps.find(s => s.step === 'candidates').count, 2);
});

test('coin metadata: stablecoins and staked SOL are excluded, governance tokens stay, non Solana coins drop', () => {
  assert.deepEqual(classifyCoin(coin('global-dollar')), { keep: false, reason: 'excluded_category', detail: 'Stablecoins' });
  assert.equal(classifyCoin(coin('jito-staked-sol')).keep, false);
  assert.equal(classifyCoin(coin('render-token')).reason, 'not_native_solana');
  const jto = classifyCoin(coin('jito-governance-token'));
  assert.equal(jto.keep, true, 'JTO is a governance token, not staked SOL');
  assert.equal(jto.division, 'DeFi');
  assert.equal(classifyCoin(coin('pudgy-penguins')).division, 'Meme');
  assert.equal(classifyCoin(coin('official-trump')).division, 'Meme');
  assert.equal(divisionOf(['Artificial Intelligence (AI)']), 'AI');
  assert.equal(divisionOf(['DePIN']), 'Infrastructure');
  assert.equal(divisionOf(['Solana Ecosystem']), 'Other');
});

test('coins/markets is built from a category or from ids, never both', () => {
  const c = paths.marketsByCategory('solana-meme-coins', 2);
  assert.match(c, /category=solana-meme-coins/);
  assert.doesNotMatch(c, /[?&]ids=/);
  const i = paths.marketsByIds(['bonk', 'dogwifcoin']);
  assert.match(i, /ids=bonk,dogwifcoin/);
  assert.doesNotMatch(i, /category=/);
  assert.throws(() => paths.marketsByCategory('a&ids=b', 1));
  assert.throws(() => paths.marketsByIds([]));
  assert.equal(fixture('markets.solana-ecosystem.p1.json').path, paths.marketsByCategory('solana-ecosystem', 1), 'the recorded fixture used the same path');
});

test('category paging stops at a short page or below the market cap floor', async () => {
  const page = (n, lastCap) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, market_cap: i === n - 1 ? lastCap : 1e9 }));
  const asked = [];
  const r = await fetchCategory(async (cat, p) => { asked.push(p); return p === 1 ? page(250, 3e6) : page(250, 100000); }, 'x');
  assert.deepEqual(asked, [1, 2]);
  assert.equal(r.rows.length, 500);
  const asked2 = [];
  await fetchCategory(async (cat, p) => { asked2.push(p); return page(40, 1e9); }, 'x');
  assert.deepEqual(asked2, [1]);
});

test('the whole universe offline from recorded answers', async () => {
  const markets = fixture('markets.solana-ecosystem.p1.json').body;
  const coins = { 'official-trump': coin('official-trump'), 'pudgy-penguins': coin('pudgy-penguins'), 'jito-staked-sol': coin('jito-staked-sol') };
  const api = {
    getCoinsList: async () => list,
    getMarketsPage: async (cat, p) => (cat === 'solana-ecosystem' && p === 1 ? markets : []),
    getCoin: async id => { if (coins[id]) return coins[id]; const e = new Error('CoinGecko 404'); e.status = 404; throw e; },
  };
  const u = await buildUniverse(api, { rules: RULES });
  const ids = u.tokens.map(t => t.id);
  assert.ok(ids.includes('official-trump'));
  assert.ok(!ids.includes('jito-staked-sol'));
  assert.ok(u.excluded.some(e => e.id === 'jito-staked-sol' && e.reason === 'excluded_category'));
  assert.equal(u.steps.at(-1).step, 'tracked');
  assert.equal(u.steps.at(-1).count, u.tokens.length);
});
