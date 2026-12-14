// The weekly report: universe, holder and price series, metrics, flags, boards, board JSON, data export.
//   node src/report.mjs [--week 2026-W50] [--force] [--dry-run] [--no-export] [--no-cards] [--allow-shrink] [--fresh-universe]
// Refuses to overwrite a sealed week without --force (a forced rebuild must be sealed again; the new
// seal points at the old one). Stops and writes nothing if more than 10% of tokens or of coin records
// fail to fetch, if nothing is left to track, or if far fewer tokens are left than on the last board.
// Every CoinGecko call goes through src/coingecko.mjs (cache, limiter, retries, monthly and project caps).
// The universe of a week is saved in data/universe/<week>.json the first time it is built; a later run
// for the same week (a rerun or a --force correction) tracks the same tokens with the same metadata and
// market caps instead of reading today's markets, unless --fresh-universe asks for a new one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, dirs, ensureDirs } from './config.mjs';
import { mapLimit, writeAtomic, flushUsage, getUsage, safeMessage, isWeek } from './util.mjs';
import * as cgApi from './coingecko.mjs';
import { paths, TTL, isCached, projectRemaining, cgStats, seriesComplete, cachedBody } from './coingecko.mjs';
import { buildUniverse, universeProblem, isCapError, refreshUniverseTokens, RULES, RULE_TEXT } from './universe.mjs';
import { THRESHOLDS } from './metrics.mjs';
import { assembleBoard } from './boards.mjs';
import { asOfFor, isoWeek, mondayOfWeek, dayOf, isoZ, WEEK } from './time.mjs';
import { canonicalJson } from '../public/canonical.js';
import { anySeal, pendingSeal, boardHash } from './seal.mjs';
import { exportWeek, readBoardBytes, listWeeks, readBoard } from './export.mjs';

export const SOURCE = {
  name: 'CoinGecko', url: 'https://www.coingecko.com',
  endpoints: [
    '/coins/list?include_platform=true',
    '/coins/markets?vs_currency=usd&category={category}&order=market_cap_desc&per_page=250&page={n}',
    '/coins/{id}',
    '/onchain/networks/solana/tokens/{mint}/holders_chart?days=max',
    '/coins/{id}/market_chart?vs_currency=usd&days=max&interval=daily',
    '/onchain/networks/solana/tokens/{mint}/info',
  ],
};
const MAX_FAIL_SHARE = 0.10;
const CONCENTRATION_MAX = 100;

class BudgetError extends Error {}
function budget(stage, needed) {
  const left = projectRemaining();
  if (needed > left) throw new BudgetError(`${stage} needs about ${needed} CoinGecko calls but only ${left} remain under CG_PROJECT_CAP=${config.cgProjectCap}. Nothing was written.`);
  return left;
}

const holdersOf = body => (body && body.data && body.data.attributes && Array.isArray(body.data.attributes.token_holders_list) ? body.data.attributes.token_holders_list : null);

// Tokens that get a top 10 concentration read: the headline token and the tops of every board.
export function concentrationTargets(core) {
  const set = new Set();
  if (core.headline && core.headline.mint) set.add(core.headline.mint);
  for (const m of core.boards.overall.slice(0, 20)) set.add(m);
  for (const list of Object.values(core.boards.divisions)) for (const m of list.slice(0, 10)) set.add(m);
  for (const m of core.boards.scatter.slice(0, 20)) set.add(m);
  for (const m of core.boards.growth.slice(0, 20)) set.add(m);
  for (const t of Object.values(core.tokens)) if (t.coinId === 'official-trump' || t.coinId === 'melania-meme') set.add(t.mint);
  return [...set].slice(0, CONCENTRATION_MAX);
}

// The saved universe of a week: data/universe/<week>.json, or, for a week built before those files
// existed, the universe the week's board itself records (every tracked token is in board.tokens).
export function readUniverse(label) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dirs.universe, label + '.json'), 'utf8'));
    if (j && j.week === label && Array.isArray(j.tokens) && j.tokens.length) return { ...j, from: 'snapshot' };
  } catch { /* no snapshot */ }
  let board = null;
  try { board = readBoard(label); } catch { return null; }
  if (!board || !board.tokens || !board.universe) return null;
  const tokens = Object.values(board.tokens).map(t => ({ id: t.coinId, mint: t.mint, symbol: t.symbol, name: t.name, image: t.image || null, marketCap: t.marketCap, division: t.division }));
  if (!tokens.length) return null;
  let duplicates = [];
  try { duplicates = JSON.parse(fs.readFileSync(path.join(dirs.runs, label + '.json'), 'utf8')).duplicates || []; } catch { /* no run log */ }
  const steps = board.universe.steps || [];
  const cand = steps.find(x => x.step === 'candidates');
  return {
    week: label, takenAt: board.builtAt, from: 'board', tokens, steps, duplicates,
    excluded: (board.universe.excluded || []).map(e => ({ id: e.coinId, mint: e.mint, symbol: e.symbol, reason: e.reason, detail: e.detail ?? null })),
    failed: (board.universe.metadataFailed || []).map(e => ({ id: e.coinId, mint: e.mint, symbol: e.symbol, reason: 'fetch_failed' })),
    candidates: cand ? cand.count : tokens.length,
  };
}
const stripFrom = ({ from, ...rest }) => rest;
function saveUniverse(label, uni, now) {
  const snap = { week: label, takenAt: isoZ(Math.floor(now / 1000) * 1000), tokens: uni.tokens, steps: uni.steps, duplicates: uni.duplicates, excluded: uni.excluded, failed: uni.failed, candidates: uni.candidates };
  writeAtomic(path.join(dirs.universe, label + '.json'), JSON.stringify(snap, null, 1));
}

// tracked count of the newest other board, or of this week's earlier build (for the shrink check)
function previousTracked(label) {
  const w = listWeeks().find(x => x <= label);
  if (!w) return null;
  try { const b = readBoard(w); return b && b.stats ? b.stats.tracked : null; } catch { return null; }
}

// api: the CoinGecko client (injected by the tests; the real one is src/coingecko.mjs)
export async function runReport({ week = null, force = false, dryRun = false, doExport = true, cards = true, allowShrink = false, freshUniverse = false, now = Date.now(), log = console.log, api = cgApi } = {}) {
  ensureDirs();
  const asOfMs = week ? mondayOfWeek(week) : asOfFor(now);
  if (asOfMs == null) throw new Error(`Not an ISO week: ${week}`);
  if (asOfMs > asOfFor(now)) throw new Error(`${week} has not started yet (or its Monday is less than an hour old)`);
  const label = isoWeek(asOfMs);
  const asOf = dayOf(asOfMs);
  if (readBoardBytes(label) && anySeal(label) && !force) {
    throw new Error(`${label} is already sealed. Use --force to rebuild it; the rebuild must then be sealed again and its seal will point at the old one.`);
  }
  const pend = readBoardBytes(label) ? pendingSeal(label) : null;
  if (pend && !force) {
    throw new Error(`a seal transaction of ${label} on ${pend.cluster} (${pend.signature}) was sent and is not confirmed yet. Run npm run seal first to settle it, or use --force to rebuild anyway (the next npm run seal settles it before sealing the new board).`);
  }
  log(`Stickiest Communities report for ${label} (as of ${isoZ(asOfMs)})`);
  log(`CoinGecko project calls used so far: ${getUsage().projectCg} of ${config.cgProjectCap}`);
  const seriesNeed = list => list.reduce((n, c) => n + (isCached(paths.holders(c.mint), { asOf, complete: seriesComplete.holders(asOf) }) ? 0 : 1) + (isCached(paths.prices(c.id), { asOf, complete: seriesComplete.prices(asOf) }) ? 0 : 1), 0);

  // 1 to 5: universe (the saved one of this week, if there is one)
  const saved = freshUniverse ? null : readUniverse(label);
  if (saved) {
    log(`universe: reusing the ${label} universe from ${saved.from === 'snapshot' ? `data/universe/${label}.json` : `the ${label} board`} (built ${saved.takenAt}): ${saved.tokens.length} tokens with their metadata and market caps from then. Use --fresh-universe to read today's markets instead.`);
    if (dryRun) {
      log(`Dry run: ${saved.tokens.length} tokens, at most ${seriesNeed(saved.tokens)} holder and price series calls (the rest are cached for this week) and at most ${CONCENTRATION_MAX} concentration calls. Nothing was written.`);
      return { dryRun: true };
    }
  } else {
    // coins/list plus up to maxPages market pages for each category
    budget('The universe step', 1 + RULES.categories.length * RULES.maxPages);
  }
  const uni = saved || await buildUniverse(api, {
    rules: RULES, log, mapLimit,
    beforeCoins: async candidates => {
      const need = candidates.filter(c => !isCached(paths.coin(c.id), { ttlMs: TTL.coin })).length;
      log(`universe: ${candidates.length} candidates, ${need} coin metadata calls needed`);
      if (dryRun) {
        // series calls: every candidate whose holder or price answer for this week is not cached yet
        // (an upper bound: some candidates are left out by their coin record and never fetched)
        const series = seriesNeed(candidates);
        throw Object.assign(new Error('dry run'), { dry: true, candidates: candidates.length, need, series });
      }
      budget('Coin metadata', need);
    },
  }).catch(e => { if (e.dry) return { dry: e }; throw e; });
  if (uni.dry) {
    log(`Dry run: ${uni.dry.candidates} candidates, ${uni.dry.need} coin metadata calls, at most ${uni.dry.series} holder and price series calls (the rest are cached for this week) and at most ${CONCENTRATION_MAX} concentration calls. Nothing was written.`);
    return { dryRun: true };
  }
  if (saved) {
    // the division rule and the other chains are applied to the saved tokens from the coin records and
    // the coin list read when that universe was built (the disk cache only, no calls)
    const list = cachedBody(paths.coinsList());
    const platforms = new Map(Array.isArray(list) ? list.filter(c => c && c.id).map(c => [c.id, c.platforms]) : []);
    const changed = refreshUniverseTokens(uni.tokens, {
      categoriesOf: id => { const c = cachedBody(paths.coin(id)); return c && Array.isArray(c.categories) ? c.categories : null; },
      platformsOf: id => platforms.get(id) || null,
    });
    if (changed && saved.from === 'snapshot') {
      log(`universe: ${changed} saved tokens got their categories, division and other chains from the cached coin records and coin list`);
      writeAtomic(path.join(dirs.universe, label + '.json'), JSON.stringify({ ...stripFrom(saved), tokens: uni.tokens }, null, 1));
    }
  }
  log(`universe: ${uni.steps.map(s => `${s.step} ${s.count}`).join(', ')}`);
  const problem = universeProblem(uni, { previousTracked: previousTracked(label), maxFailShare: MAX_FAIL_SHARE, allowShrink });
  if (problem) { flushUsage(); throw new Error(`The universe step failed: ${problem}. Nothing was written.`); }

  // series: holders (E5) and prices (E8), keyed by asOf in the cache
  const need = seriesNeed(uni.tokens);
  log(`series: ${uni.tokens.length} tokens, ${need} calls needed`);
  budget('Holder and price series', need);
  const idMismatch = [];
  let done = 0;
  const notFound = [];
  // stop as soon as more than 10% of the tokens have failed, not after every token was tried
  let failedSoFar = 0;
  const maxFails = MAX_FAIL_SHARE * uni.tokens.length;
  const entries = await mapLimit(uni.tokens, 6, async meta => {
    try {
      // a 404 is an answer, not a fetch failure: no holder chart means no holder history (the token
      // is listed as not ranked for that reason, and its prices are not asked for); no price chart
      // means no price
      let holders = [];
      try {
        const hBody = await api.getHolders(meta.mint, asOf);
        holders = holdersOf(hBody);
        if (!holders) throw new Error('holders_chart answer has no token_holders_list');
        const cgId = hBody.meta && hBody.meta.token && hBody.meta.token.coingecko_coin_id;
        if (cgId && cgId !== meta.id) idMismatch.push({ mint: meta.mint, ours: meta.id, holdersChart: cgId });
      } catch (e) {
        if (e.status !== 404) throw e;
        notFound.push({ mint: meta.mint, coinId: meta.id, endpoint: 'holders_chart' });
        return { meta, holders: [], prices: [] };
      }
      let prices = [];
      try {
        const pBody = await api.getPrices(meta.id, asOf);
        prices = Array.isArray(pBody && pBody.prices) ? pBody.prices : [];
      } catch (e) {
        if (e.status !== 404) throw e;
        notFound.push({ mint: meta.mint, coinId: meta.id, endpoint: 'market_chart' });
      }
      if (++done % 50 === 0) log(`series: ${done} of ${uni.tokens.length}`);
      return { meta, holders, prices };
    } catch (e) {
      if (isCapError(e)) throw e;
      if (++failedSoFar > maxFails) throw Object.assign(new Error(`more than 10% of the ${uni.tokens.length} tokens failed to fetch, so the run stopped early. Nothing was written. Last error: ${safeMessage(e)}`), { stop: true });
      return { meta, failed: true, error: safeMessage(e), status: e.status || null };
    }
  }).catch(e => { flushUsage(); throw e; });
  const realFailures = entries.filter(e => e.failed);
  if (realFailures.length > MAX_FAIL_SHARE * entries.length) {
    flushUsage();
    throw new Error(`${realFailures.length} of ${entries.length} tokens failed to fetch (more than 10%). Nothing was written. First error: ${realFailures[0].error}`);
  }

  // movement compares with last week's published (and sealed) board when there is one
  let published = null;
  try { published = readBoard(isoWeek(asOfMs - WEEK)); } catch { published = null; }
  const core = assembleBoard(entries, asOfMs, THRESHOLDS, { published });

  // top 10 wallet concentration (E9, cached 6 days) for the tokens people will look at: a snapshot
  // read while the board is built, sealed with it; `at` is CoinGecko's own last_updated time and
  // `fetchedAt` the time the answer was fetched (from the cache entry when it came from there)
  const targets = concentrationTargets(core);
  const needInfo = targets.filter(m => !isCached(paths.info(m), { ttlMs: TTL.info })).length;
  budget('Top 10 concentration', needInfo);
  await mapLimit(targets, 6, async mint => {
    try {
      const r = api.getInfoDated ? await api.getInfoDated(mint) : { body: await api.getInfo(mint), fetchedAt: null };
      const j = r && r.body;
      const h = j && j.data && j.data.attributes && j.data.attributes.holders;
      const top10 = h && h.distribution_percentage ? Number(h.distribution_percentage.top_10) : NaN;
      if (isFinite(top10)) core.tokens[mint].concentration = { top10: Math.round(top10 * 100) / 100, at: h.last_updated || null, fetchedAt: r.fetchedAt ? isoZ(Math.floor(Date.parse(r.fetchedAt) / 1000) * 1000) : null };
    } catch { /* optional context: a failure leaves it null */ }
  });

  const board = {
    schema: 'stickiest/board@1',
    week: label,
    asOf: isoZ(asOfMs),
    builtAt: isoZ(Math.floor(now / 1000) * 1000),
    source: SOURCE,
    universe: {
      rule: RULE_TEXT, categories: RULES.categories, minMarketCap: RULES.minMarketCap, minVolume24h: RULES.minVolume24h, cap: RULES.cap,
      // when the markets that chose these tokens were read (the saved universe's time on a rebuild)
      takenAt: saved && saved.takenAt ? saved.takenAt : isoZ(Math.floor(now / 1000) * 1000),
      steps: uni.steps,
      excluded: uni.excluded.map(e => ({ coinId: e.id, mint: e.mint, symbol: String(e.symbol || '').toUpperCase(), reason: e.reason, detail: e.detail })),
      metadataFailed: uni.failed.map(e => ({ coinId: e.id, mint: e.mint, symbol: String(e.symbol || '').toUpperCase() })),
    },
    thresholds: THRESHOLDS,
    ...core,
  };
  const text = canonicalJson(board);
  const file = path.join(dirs.boards, label + '.json');
  writeAtomic(file, text);
  const run = {
    week: label, asOf: board.asOf, builtAt: board.builtAt, sha256: boardHash(board), bytes: Buffer.byteLength(text),
    calls: { network: cgStats.calls, cached: cgStats.cached, failed: cgStats.failed, projectTotal: getUsage().projectCg },
    universe: uni.steps, universeFrom: saved ? { from: saved.from, takenAt: saved.takenAt } : { from: 'live' }, duplicates: uni.duplicates, idMismatch,
    fetchFailed: realFailures.map(e => ({ mint: e.meta.mint, coinId: e.meta.id, error: e.error })),
    notFound,
  };
  writeAtomic(path.join(dirs.runs, label + '.json'), JSON.stringify(run, null, 1));
  if (!saved || saved.from !== 'snapshot') saveUniverse(label, uni, now);
  flushUsage();
  log(`board: ${file} (${run.bytes} bytes, sha256 ${run.sha256})`);
  log(`tracked ${board.stats.tracked}, ranked ${board.stats.ranked}, not ranked ${board.notRanked.length}, fetch failures ${realFailures.length}, id mismatches ${idMismatch.length}`);
  log(`headline: ${board.headline.text}`);
  log(`CoinGecko calls this run: ${cgStats.calls} network, ${cgStats.cached} from cache; project total ${getUsage().projectCg} of ${config.cgProjectCap}`);
  if (doExport) {
    const x = exportWeek(label);
    log(`export: ${x.tokens} token files and the thread written under dist/`);
    const { buildSite } = await import('./build.mjs');
    await buildSite({ log, cards });
  }
  return { board, run };
}

// command line
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = { force: false, dryRun: false, doExport: true, cards: true, allowShrink: false, freshUniverse: false };
  const usage = 'Usage: node src/report.mjs [--week 2026-W50] [--force] [--dry-run] [--no-export] [--no-cards] [--allow-shrink] [--fresh-universe]';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--week') { opt.week = args[++i]; if (!isWeek(opt.week)) { console.error(usage); process.exit(2); } }
    else if (a === '--force') opt.force = true;
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--no-export') opt.doExport = false;
    else if (a === '--no-cards') opt.cards = false;
    else if (a === '--allow-shrink') opt.allowShrink = true;
    else if (a === '--fresh-universe') opt.freshUniverse = true;
    else { console.error(usage); process.exit(2); }
  }
  try { await runReport(opt); }
  catch (e) { flushUsage(); console.error(`report failed: ${safeMessage(e)}`); process.exitCode = 1; }
}
