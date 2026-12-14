// Small shared helpers: rate limiting, bounded concurrency, usage counters, safe error text.
// Copied from Rug Detective src/util.mjs and trimmed; the usage file also keeps a project total.
import fs from 'node:fs';
import path from 'node:path';
import { config, dirs } from './config.mjs';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const isAddress = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export const isWeek = s => typeof s === 'string' && /^\d{4}-W\d{2}$/.test(s);

// A token image is an absolute https URL or nothing. CoinGecko answers "missing_large.png" (a relative
// placeholder) for a coin without a logo; shipped as an img src it asks the site for a file that does
// not exist (review of 2026-12-14, AI Frontier).
export function cleanImage(u) {
  if (typeof u !== 'string' || u.length > 2048) return null;
  if (!/^https:\/\/[^\s"'<>\\]+$/i.test(u)) return null;
  try { const x = new URL(u); return x.protocol === 'https:' && x.hostname ? u : null; } catch { return null; }
}

// Error text that is safe to show to visitors: no URLs, no keys, short.
export function safeMessage(e) {
  let m = String((e && e.message) || e || 'Unknown error');
  for (const k of [config.cgKey, config.heliusKey, config.sealSecret, config.sealRpcUrl]) {
    if (k && k.length >= 8) m = m.split(k).join('[hidden]');
  }
  m = m.replace(/https?:\/\/[^\s'"]+/g, '[url]').replace(/((?:api[-_]?)?key|token|secret)=[^\s&'"]+/gi, '$1=[hidden]');
  return m.length > 300 ? m.slice(0, 297) + '...' : m;
}

// Token bucket with a concurrency cap. Rate adapts: halves on a 429, creeps back up on success.
export class Limiter {
  constructor({ rps, concurrency, minRps = 0.3, name = '' }) {
    this.maxRps = rps; this.rps = rps; this.minRps = minRps; this.conc = concurrency; this.name = name;
    this.active = 0; this.queue = []; this.next = 0; this.okStreak = 0;
  }
  async run(fn) {
    await new Promise(res => { this.queue.push(res); this.#pump(); });
    try { return await fn(); } finally { this.active--; this.#pump(); }
  }
  #pump() {
    if (this.timer) return;
    while (this.queue.length && this.active < this.conc) {
      const now = Date.now();
      if (now < this.next) { this.timer = setTimeout(() => { this.timer = null; this.#pump(); }, this.next - now); return; }
      this.next = Math.max(now, this.next) + 1000 / this.rps;
      this.active++;
      this.queue.shift()();
    }
  }
  throttled() { this.rps = Math.max(this.minRps, this.rps / 2); this.okStreak = 0; this.next = Date.now() + 1500; }
  ok() { if (++this.okStreak >= 20 && this.rps < this.maxRps) { this.rps = Math.min(this.maxRps, this.rps * 1.15); this.okStreak = 0; } }
}

// Run fn over items with at most n in flight; keeps input order in the result.
// Once one call throws, no worker starts another item (calls already running finish), so a stopped
// run does not keep calling the API in the background.
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length); let i = 0, stopped = false;
  async function worker() {
    while (!stopped && i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch (e) { stopped = true; throw e; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// Usage counters in data/usage.json: monthly CoinGecko and RPC calls, plus projectCg, the project's
// running total of CoinGecko calls (never reset; CG_PROJECT_CAP is checked against it).
// Several processes may count at once (the server reads the chain, a report calls CoinGecko), so each
// process keeps only its own unsaved increments and adds them to the file under a lock: no process
// ever writes back another process's stale totals.
const usageFile = () => path.join(dirs.data, 'usage.json');
const month = () => new Date().toISOString().slice(0, 7);
let disk = null, readAt = 0, pending = {};
function readDisk() { try { return JSON.parse(fs.readFileSync(usageFile(), 'utf8')); } catch { return null; } }
// the file's values plus this process's pending increments; a new month resets the monthly counters
function merged(d) {
  const m = month();
  const out = d && d.month === m ? { cg: 0, rpc: 0, ...d } : { ...(d || {}), month: m, cg: 0, rpc: 0 };
  out.projectCg = (d && +d.projectCg) || 0;
  for (const [k, n] of Object.entries(pending)) out[k] = (+out[k] || 0) + n;
  return out;
}
function loadUsage() {
  if (!disk || Date.now() - readAt > 1000) { disk = readDisk(); readAt = Date.now(); }
  return merged(disk);
}
function withLock(fn) {
  const lock = usageFile() + '.lock';
  const until = Date.now() + 3000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // a lock left by a crashed process is cleared after 10 seconds
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.rmdirSync(lock); continue; } } catch { continue; }
      if (Date.now() > until) throw new Error('usage.json is locked by another process');
      const w = Date.now() + 15; while (Date.now() < w) { /* brief wait */ }
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch { /* already gone */ } }
}
export function flushUsage() {
  if (!Object.keys(pending).length) return;
  fs.mkdirSync(dirs.data, { recursive: true });
  withLock(() => {
    const out = merged(readDisk());
    writeAtomic(usageFile(), JSON.stringify(out));
    pending = {};
    disk = out; readAt = Date.now();
  });
}
let saveTimer = null;
export function addUsage(key, n = 1) {
  pending[key] = (pending[key] || 0) + n;
  if (key === 'cg') pending.projectCg = (pending.projectCg || 0) + n;
  if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; try { flushUsage(); } catch { /* next flush retries */ } }, 1000);
}
export const getUsage = () => ({ ...loadUsage() });

export const round = (x, d = 2) => (x == null || !isFinite(x) ? x : Math.round(x * 10 ** d) / 10 ** d);
export function median(arr) { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// Write to a tmp file, then rename over the target, so a reader never sees half a file.
export function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, data);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      // Windows refuses a rename while another process has the target open; try again shortly
      if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw e; }
      const until = Date.now() + 50 * (i + 1); while (Date.now() < until) { /* brief wait */ }
    }
  }
}
