// The watchlist: tokens a reader follows, kept in this browser only (localStorage, nothing is sent
// anywhere). Each entry remembers the week it was added, so the home page can say what changed since.
// The pure parts (parse, toggle, the change text) run in Node for the tests.
import { pct1, weekTitle } from './format.js';

export const WATCH_KEY = 'stk-watch';
export const WATCH_MAX = 50;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WEEK = /^\d{4}-W\d{2}$/;

// a stored list, cleaned: only well formed entries, no duplicates, at most WATCH_MAX
export function parseWatch(text) {
  let raw;
  try { raw = JSON.parse(text || '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const seen = new Set(), out = [];
  for (const e of raw) {
    if (!e || typeof e.m !== 'string' || !MINT.test(e.m) || seen.has(e.m)) continue;
    if (typeof e.week !== 'string' || !WEEK.test(e.week)) continue;
    seen.add(e.m);
    out.push({ m: e.m, s: typeof e.s === 'string' ? e.s.slice(0, 24) : '', week: e.week });
    if (out.length >= WATCH_MAX) break;
  }
  return out;
}

// add or remove one token; returns the new list (newest first)
export function toggleWatch(list, { m, s, week }) {
  if (list.some(e => e.m === m)) return list.filter(e => e.m !== m);
  return [{ m, s: String(s || '').slice(0, 24), week }, ...list].slice(0, WATCH_MAX);
}

// What changed since the week a token was followed. now and then are compact table rows
// ({ ro, tied, r, sc }) of the current week and of the week it was added (then may be missing).
export function sinceText(entry, now, then, currentWeek, { boardMissing = false } = {}) {
  if (!now) return `Not on this week's board. Followed since ${weekTitle(entry.week)}.`;
  if (entry.week === currentWeek) return `Followed this week. Next week's board shows what changed.`;
  if (boardMissing) return `Followed since ${weekTitle(entry.week)}; that week's board is not on this site, so there is nothing to compare.`;
  if (!then) return `Followed since ${weekTitle(entry.week)}; that week's board has no row for it to compare.`;
  const pos = r => (r.ro ? `${r.tied ? '=' : '#'}${r.ro}` : 'not ranked');
  const parts = [];
  if (pos(then) !== pos(now)) {
    const moved = then.ro && now.ro ? then.ro - now.ro : null;
    parts.push(`position ${pos(then)} to ${pos(now)}${moved ? ` (${moved > 0 ? 'up' : 'down'} ${Math.abs(moved)})` : ''}`);
  } else parts.push(`still ${pos(now)}`);
  parts.push(pct1(then.r) === pct1(now.r) ? `kept still ${pct1(now.r)}%` : `kept ${pct1(then.r)}% to ${pct1(now.r)}%`);
  return `Since ${weekTitle(entry.week)}: ${parts.join(', ')}.`;
}

// ---------- browser only ----------
export function readStored() {
  try { return parseWatch(localStorage.getItem(WATCH_KEY)); } catch { return []; }
}
export function writeStored(list) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); return true; } catch { return false; }
}
