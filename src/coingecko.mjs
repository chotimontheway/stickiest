// CoinGecko Pro API client: one shared rate limiter, retries, a monthly cap, a project cap and a disk
// cache. Copied from Rug Detective src/coingecko.mjs and adapted: every cached answer carries its
// fetch time, each endpoint has its own TTL, and the weekly series are keyed by path plus asOf.
// Server side only: the key is read from config and never leaves this file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, dirs } from './config.mjs';
import { Limiter, sleep, addUsage, getUsage, writeAtomic } from './util.mjs';

const BASE = 'https://pro-api.coingecko.com/api/v3';
const limiter = new Limiter({ rps: config.cgRpm / 60, concurrency: 6, name: 'coingecko' });
export const cgStats = { calls: 0, cached: 0, failed: 0, failStreak: 0 };
// Outage stop (review of 2026-12-14): a call that ends without an answer after its retries counts
// towards a streak, any answer resets it. After OUTAGE_STREAK calls in a row without an answer every
// further call fails at once with a stop error, so a run during a CoinGecko outage ends in minutes
// instead of hours and stops spending attempts against CG_PROJECT_CAP. Calls that got no HTTP
// response (a timeout or a refused connection) are tried at most NO_RESPONSE_TRIES times.
export const OUTAGE_STREAK = 8;
const NO_RESPONSE_TRIES = 2;
export const resetOutage = () => { cgStats.failStreak = 0; };

export class CgError extends Error { constructor(msg, status, { stop = false } = {}) { super(msg); this.status = status; if (stop) this.stop = true; } }

const H = 3600e3, D = 24 * H;
// TTL per endpoint (section 9 of the spec). Weekly series use asOf keys instead and never expire,
// but only once the answer holds the asOf point: an answer without it (fetched too soon after Monday
// 00:00 UTC, or for a token CoinGecko has not updated) is reused for at most TTL.partial.
export const TTL = { list: 7 * D, markets: 6 * H, coin: 30 * D, info: 6 * D, partial: 6 * H };

// Does a weekly series answer already hold the asOf point? asOf is a YYYY-MM-DD Monday.
const asOfMs = asOf => Date.parse(String(asOf).slice(0, 10) + 'T00:00:00Z');
export const seriesComplete = {
  holders: asOf => body => {
    const list = body && body.data && body.data.attributes && body.data.attributes.token_holders_list;
    return Array.isArray(list) && list.some(p => Array.isArray(p) && Date.parse(p[0]) >= asOfMs(asOf) - H);
  },
  prices: asOf => body => Array.isArray(body && body.prices) && body.prices.some(p => Array.isArray(p) && Math.abs(Number(p[0]) - asOfMs(asOf)) < H),
};

// Path builders. coins/markets is built from either a category or a list of ids, never both: when
// `category` is given CoinGecko ignores `ids` (measured 2026-12-07).
export const paths = {
  coinsList: () => '/coins/list?include_platform=true',
  marketsByCategory: (category, page) => {
    if (!/^[a-z0-9-]+$/.test(category)) throw new Error('bad category');
    return `/coins/markets?vs_currency=usd&category=${category}&order=market_cap_desc&per_page=250&page=${page}&sparkline=false&price_change_percentage=7d,30d`;
  },
  marketsByIds: ids => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 250) throw new Error('give 1 to 250 ids');
    return `/coins/markets?vs_currency=usd&ids=${ids.map(encodeURIComponent).join(',')}&per_page=250`;
  },
  coin: id => `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
  holders: mint => `/onchain/networks/solana/tokens/${mint}/holders_chart?days=max`,
  prices: id => `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=max&interval=daily`,
  info: mint => `/onchain/networks/solana/tokens/${mint}/info`,
};

const cacheFile = key => path.join(dirs.cg, crypto.createHash('sha1').update(key).digest('hex') + '.json');
const cacheKey = (p, asOf) => (asOf ? `${p}|${asOf}` : p);

function readCache(key, ttlMs, now, complete = null) {
  let j;
  try { j = JSON.parse(fs.readFileSync(cacheFile(key), 'utf8')); } catch { return null; }
  if (!j || j.key !== key || !j.fetchedAt) return null;
  const age = now - Date.parse(j.fetchedAt);
  if (ttlMs !== Infinity && age > ttlMs) return null;
  // an asOf answer without the asOf point counts only while it is young
  if (complete && !j.notFound && !complete(j.body) && age > TTL.partial) return null;
  return j;
}
// writeAtomic retries a rename that Windows refuses while another process (an antivirus scan, a
// reader) holds the file. A cache write that still fails is not an error: the answer was fetched and
// paid for, so the caller gets it anyway (the next run fetches it again).
export function writeCache(key, entry, { write = writeAtomic } = {}) {
  try { write(cacheFile(key), JSON.stringify({ key, ...entry })); return true; } catch { return false; }
}

// true when a call for this path would be answered from the disk cache
export function isCached(p, { ttlMs = 0, asOf = null, complete = null, now = Date.now() } = {}) {
  return !!readCache(cacheKey(p, asOf), asOf ? Infinity : ttlMs, now, asOf ? complete : null);
}

// A cached answer for a path whatever its age, or null; never calls the network. Used to read coin
// records and the coin list saved with a week's universe when that week is rebuilt.
export function cachedBody(p) {
  const j = readCache(cacheKey(p, null), Infinity, Date.now());
  return j && !j.notFound ? j.body : null;
}

// Projected total after `n` more network calls, for the pre-stage budget check.
export function projectRemaining() { return config.cgProjectCap - (getUsage().projectCg || 0); }

// GET a CoinGecko path. ttlMs: how old a cached answer may be (0 = no cache). asOf: an ISO date that
// becomes part of the cache key; such entries never expire (a past week is never refetched) once
// complete(body) says the answer holds the asOf point.
// A 404 is cached like an answer, so a rerun of the same week does not ask again.
// withMeta: return { body, fetchedAt } (the time the answer was fetched, from the cache entry or now)
export async function cg(p, { ttlMs = 0, asOf = null, complete = null, withMeta = false } = {}) {
  const key = cacheKey(p, asOf);
  const useCache = !!asOf || ttlMs > 0;
  if (useCache) {
    const hit = readCache(key, asOf ? Infinity : ttlMs, Date.now(), asOf ? complete : null);
    if (hit) {
      cgStats.cached++;
      if (hit.notFound) throw new CgError('CoinGecko 404: Not found', 404);
      return withMeta ? { body: hit.body, fetchedAt: hit.fetchedAt } : hit.body;
    }
  }
  if (!config.cgKey) throw new CgError('COINGECKO_API_KEY is not set', 401);
  if (cgStats.failStreak >= OUTAGE_STREAK) throw new CgError(`CoinGecko looks unreachable: ${cgStats.failStreak} calls in a row got no answer after their retries. Stopped.`, 503, { stop: true });
  let noResponse = 0;
  for (let i = 0; i < 6; i++) {
    const u = getUsage();
    if (u.cg >= config.cgMonthlyCap) throw new CgError('Monthly CoinGecko call cap reached (CG_MONTHLY_CAP)', 429);
    if ((u.projectCg || 0) >= config.cgProjectCap) throw new CgError('Project CoinGecko call cap reached (CG_PROJECT_CAP)', 429);
    const res = await limiter.run(async () => {
      cgStats.calls++; addUsage('cg');
      try {
        const r = await fetch(BASE + p, { headers: { 'x-cg-pro-api-key': config.cgKey, accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
        const body = await r.json().catch(() => null);
        return { status: r.status, body };
      } catch (e) { return { status: 0, body: null }; }
    });
    if (res.status === 200 && res.body != null) {
      limiter.ok();
      cgStats.failStreak = 0;
      const fetchedAt = new Date().toISOString();
      if (useCache) writeCache(key, { fetchedAt, body: res.body });
      return withMeta ? { body: res.body, fetchedAt } : res.body;
    }
    if (res.status === 429) { limiter.throttled(); await sleep(2000 * (i + 1)); continue; }
    if (res.status === 0 && ++noResponse >= NO_RESPONSE_TRIES) break;
    if (res.status === 0 || res.status >= 500 || res.status === 200) { await sleep(1000 * (i + 1)); continue; }
    // an HTTP answer (even an error) shows CoinGecko is reachable
    cgStats.failStreak = 0;
    if (res.status === 404 && useCache) writeCache(key, { fetchedAt: new Date().toISOString(), notFound: true });
    const b = res.body || {};
    const msg = b.error || (b.errors && b.errors[0] && b.errors[0].title) || (b.status && b.status.error_message) || JSON.stringify(b).slice(0, 200);
    cgStats.failed++;
    throw new CgError(`CoinGecko ${res.status}: ${msg}`, res.status);
  }
  cgStats.failed++;
  cgStats.failStreak++;
  throw new CgError('CoinGecko request failed after retries: ' + p.split('?')[0], 503);
}

// Endpoint helpers with their cache rules
export const getCoinsList = () => cg(paths.coinsList(), { ttlMs: TTL.list });
export const getMarketsPage = (category, page) => cg(paths.marketsByCategory(category, page), { ttlMs: TTL.markets });
export const getCoin = id => cg(paths.coin(id), { ttlMs: TTL.coin });
export const getHolders = (mint, asOf) => cg(paths.holders(mint), { asOf, complete: seriesComplete.holders(asOf) });
export const getPrices = (id, asOf) => cg(paths.prices(id), { asOf, complete: seriesComplete.prices(asOf) });
export const getInfo = mint => cg(paths.info(mint), { ttlMs: TTL.info });
// the same answer with the time it was fetched (the top 10 snapshot names that date)
export const getInfoDated = mint => cg(paths.info(mint), { ttlMs: TTL.info, withMeta: true });
