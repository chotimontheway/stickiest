// runReport end to end on fixture answers, offline, in a temp data folder (review of 2026-12-14): the
// dry run, the written board and its run log, the early stop at 10% failures, a sealed week refused
// without --force, and a rebuild of a past week that tracks the universe it was first built with.
// The data folder is set before any project module loads, so nothing here touches data/ or dist/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-report-'));
process.env.STICKIEST_DATA_DIR = path.join(DIR, 'data');
process.env.STICKIEST_DIST_DIR = path.join(DIR, 'dist');
process.env.STICKIEST_NO_ENV = '1';
process.env.COINGECKO_API_KEY = '';
process.env.CG_PROJECT_CAP = '15000';

const { runReport } = await import('../src/report.mjs');
const { META, holders, prices } = await import('./helpers.mjs');
const { dirs } = await import('../src/config.mjs');

const NOW = Date.parse('2026-12-07T16:00:00Z');
const quiet = () => {};
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

// a fake CoinGecko built from the recorded fixtures; `markets` decides which coins the category lists
function fakeApi({ markets = Object.keys(META), failHolders = new Set(), calls = { n: 0 } } = {}) {
  const byId = Object.fromEntries(Object.entries(META).map(([k, m]) => [m.id, { k, m }]));
  const count = fn => async (...a) => { calls.n++; return fn(...a); };
  return {
    calls,
    getCoinsList: count(async () => Object.values(META).map(m => ({ id: m.id, symbol: m.symbol.toLowerCase(), name: m.name, platforms: { solana: m.mint } }))),
    getMarketsPage: count(async (cat, page) => (cat === 'solana-meme-coins' && page === 1 ? markets.map((k, i) => ({ id: META[k].id, symbol: META[k].symbol.toLowerCase(), name: META[k].name, market_cap: 5e8 - i * 1e6, total_volume: 1e6, image: null })) : [])),
    getCoin: count(async id => ({ id, name: byId[id].m.name, asset_platform_id: 'solana', categories: [byId[id].m.division === 'Meme' ? 'Meme' : 'Decentralized Finance (DeFi)'], image: { large: null } })),
    getHolders: count(async mint => {
      const k = Object.keys(META).find(x => META[x].mint === mint);
      if (failHolders.has(k)) throw Object.assign(new Error('CoinGecko request failed after retries'), { status: 503 });
      return { data: { attributes: { token_holders_list: holders(k) } }, meta: { token: { coingecko_coin_id: META[k].id } } };
    }),
    getPrices: count(async id => ({ prices: prices(byId[id].k) })),
    getInfoDated: count(async () => ({ body: { data: { attributes: { holders: { distribution_percentage: { top_10: 12.345 }, last_updated: '2026-12-07T10:00:00Z' } } } }, fetchedAt: '2026-12-07T15:59:30.123Z' })),
  };
}
const reset = () => { fs.rmSync(DIR, { recursive: true, force: true }); };
test.after(reset);

test('dry run: writes nothing', async () => {
  const r = await runReport({ dryRun: true, now: NOW, log: quiet, api: fakeApi() });
  assert.deepEqual(r, { dryRun: true });
  assert.ok(!fs.existsSync(path.join(dirs.boards, '2026-W50.json')));
  assert.ok(!fs.existsSync(path.join(dirs.runs, '2026-W50.json')));
});

test('more than 10% of tokens failing stops the run early and writes nothing', async () => {
  const api = fakeApi({ failHolders: new Set(['bonk', 'wif']) });
  await assert.rejects(runReport({ now: NOW, log: quiet, doExport: false, api }), /more than 10% of the 7 tokens failed to fetch, so the run stopped early/);
  assert.ok(!fs.existsSync(path.join(dirs.boards, '2026-W50.json')));
  assert.ok(!fs.existsSync(path.join(dirs.runs, '2026-W50.json')));
});

test('a full run writes the board, a run log whose sha256 and size match it, and the universe snapshot', async () => {
  const r = await runReport({ now: NOW, log: quiet, doExport: false, api: fakeApi() });
  const bytes = fs.readFileSync(path.join(dirs.boards, '2026-W50.json'));
  const run = JSON.parse(fs.readFileSync(path.join(dirs.runs, '2026-W50.json'), 'utf8'));
  assert.equal(run.sha256, sha(bytes));
  assert.equal(run.bytes, bytes.length);
  assert.equal(run.builtAt, '2026-12-07T16:00:00Z');
  assert.equal(r.board.stats.tracked, 7);
  assert.deepEqual(run.universeFrom, { from: 'live' });
  const snap = JSON.parse(fs.readFileSync(path.join(dirs.universe, '2026-W50.json'), 'utf8'));
  assert.equal(snap.tokens.length, 7);
  // the top 10 snapshot carries the time it was fetched
  const withConc = Object.values(r.board.tokens).filter(t => t.concentration);
  assert.ok(withConc.length > 0);
  assert.deepEqual(withConc[0].concentration, { top10: 12.35, at: '2026-12-07T10:00:00Z', fetchedAt: '2026-12-07T15:59:30Z' });
});

test('a rebuild of the week tracks the universe it was first built with; --fresh-universe reads the markets again', async () => {
  // today's markets list only three of the seven coins
  const api = fakeApi({ markets: ['trump', 'bonk', 'wif'] });
  const r = await runReport({ week: '2026-W50', now: NOW + 7 * 864e5, log: quiet, doExport: false, api });
  assert.equal(r.board.stats.tracked, 7, 'same tokens as the first build');
  assert.equal(r.run.universeFrom.from, 'snapshot');
  assert.equal(api.calls.n > 0, true);
  const fresh = await runReport({ week: '2026-W50', now: NOW + 7 * 864e5, log: quiet, doExport: false, freshUniverse: true, allowShrink: true, api: fakeApi({ markets: ['trump', 'bonk', 'wif'] }) });
  assert.equal(fresh.board.stats.tracked, 3);
});

test('a week built before universe snapshots existed takes its universe from its own board', async () => {
  // put back the 7 token board, then remove the snapshot
  await runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, freshUniverse: true, api: fakeApi() });
  fs.rmSync(path.join(dirs.universe, '2026-W50.json'));
  const r = await runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, api: fakeApi({ markets: ['trump'] }) });
  assert.equal(r.board.stats.tracked, 7);
  assert.equal(r.run.universeFrom.from, 'board');
  assert.ok(fs.existsSync(path.join(dirs.universe, '2026-W50.json')), 'the snapshot is written from then on');
});

test('a sealed week is refused without --force', async () => {
  const bytes = fs.readFileSync(path.join(dirs.boards, '2026-W50.json'));
  fs.mkdirSync(path.join(dirs.seals, 'devnet'), { recursive: true });
  fs.writeFileSync(path.join(dirs.seals, 'devnet', '2026-W50.json'), JSON.stringify({ week: '2026-W50', cluster: 'devnet', status: 'confirmed', sha256: sha(bytes), signature: 'x', prev: null }));
  await assert.rejects(runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, api: fakeApi() }), /already sealed\. Use --force/);
  const r = await runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, force: true, api: fakeApi() });
  assert.equal(r.board.week, '2026-W50');
});

test('a week whose seal transaction was sent but not confirmed is refused without --force (review of 2026-12-14)', async () => {
  fs.rmSync(path.join(dirs.seals, 'devnet', '2026-W50.json'), { force: true });
  const bytes = fs.readFileSync(path.join(dirs.boards, '2026-W50.json'));
  fs.mkdirSync(path.join(dirs.seals, 'devnet'), { recursive: true });
  fs.writeFileSync(path.join(dirs.seals, 'devnet', '2026-W50.json'), JSON.stringify({ week: '2026-W50', cluster: 'devnet', status: 'pending', sha256: sha(bytes), signature: 'pendingsig', prev: null }));
  await assert.rejects(runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, api: fakeApi() }), /pendingsig\) was sent and is not confirmed yet/);
  const r = await runReport({ week: '2026-W50', now: NOW, log: quiet, doExport: false, force: true, api: fakeApi() });
  assert.equal(r.board.week, '2026-W50');
  fs.rmSync(path.join(dirs.seals, 'devnet', '2026-W50.json'), { force: true });
});
