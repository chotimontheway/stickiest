// Token rows, boards, movement and the headline (spec 5.4 to 5.6, 6). Pure functions: no I/O.
import { WEEK, dayOf, isoWeek, longDate } from './time.mjs';
import { THRESHOLDS, computeMetrics } from './metrics.mjs';
import { computeFlags, isEligible, firstBlocking } from './flags.mjs';
import { tokenSentence, headlineText, int, pct } from './text.mjs';
import { DIVISION_NAMES, chainName, chainList } from './universe.mjs';
import { median, cleanImage } from './util.mjs';

const r4 = x => (x == null || !isFinite(x) ? null : Math.round(x * 10000) / 10000);
const sig = x => (x == null || !isFinite(x) ? null : Number(Number(x).toPrecision(6)));

const NOT_RANKED_TEXT = {
  no_holder_data: 'CoinGecko has no holder history for this mint.',
  fetch_failed: 'The CoinGecko data could not be fetched for this run.',
  small_drawdown: 'The price is not at least half below its high in the window, so this token is not on the Stickiest ranking; it can still appear on the other tabs.',
};

// One token row from its universe entry and the two raw series. Returns { token } or { notRanked }.
export function buildToken(meta, holdersList, pricesList, asOfMs, th = THRESHOLDS) {
  const m = computeMetrics(holdersList, pricesList, asOfMs, th);
  if (!m.ok) return { notRanked: { mint: meta.mint, coinId: meta.id, symbol: meta.symbol, name: meta.name, reason: m.reason, text: NOT_RANKED_TEXT[m.reason] || m.reason } };
  const { flags, spikes } = computeFlags(m, asOfMs, th);
  // holder counts come from the Solana mint only; a coin that also lives on other chains says so
  // (review of 2026-12-14: ELIZAOS, about 55% of its holders on Solana)
  const others = Array.isArray(meta.otherChains) ? meta.otherChains.filter(c => typeof c === 'string' && c) : [];
  if (others.length) flags.push({ code: 'other_chains', text: `Holder counts are for the Solana token only; this coin also exists on ${chainList(others.map(chainName))}, and holders there are not counted.`, at: null, chains: others });
  const token = {
    mint: meta.mint, coinId: meta.id, symbol: meta.symbol, name: meta.name, division: meta.division,
    image: cleanImage(meta.image), marketCap: meta.marketCap != null ? Math.round(meta.marketCap) : null,
    rank: { overall: null, tied: false, division: null, move: null },
    holders: {
      now: m.holders.now, peak: m.holders.peak, peakAt: m.holders.peakAt, retention: r4(m.holders.retention),
      h1w: r4(m.holders.h1w), h4w: r4(m.holders.h4w), form: m.holders.form, lastAt: m.lastAt,
    },
    price: {
      now: sig(m.price.now), peak: sig(m.price.peak), peakAt: m.price.peakAt, drawdown: r4(m.price.drawdown),
      p1w: r4(m.price.p1w), p4w: r4(m.price.p4w), sinceHolderPeak: r4(m.price.sinceHolderPeak),
      windowStart: m.price.windowStart, firstAt: m.price.firstAt,
    },
    score: m.score,
    eligible: isEligible(flags),
    flags,
    concentration: null,
    series: { t: m.series.t, h: m.series.h, p: m.series.p.map(sig), priceBase: m.priceBase ? { ...m.priceBase, value: sig(m.priceBase.value) } : null },
    sentence: '',
  };
  token.sentence = tokenSentence(token);
  // kept outside the sealed row: spike times for the growth board rule
  Object.defineProperty(token, '_spikeTimes', { value: spikes.map(s => s.t), enumerable: false });
  return { token };
}

// Competition ranking on score: 1, 2, =3, =3, 5
function positions(rows) {
  const out = new Map();
  rows.forEach((t, i) => {
    const prev = rows[i - 1];
    const pos = prev && prev.score === t.score ? out.get(prev.mint).pos : i + 1;
    out.set(t.mint, { pos, tied: false });
    if (prev && prev.score === t.score) { out.get(prev.mint).tied = true; out.get(t.mint).tied = true; }
  });
  return out;
}

// The weekly holder steps inside the last 4 weeks, from the row's chart series (weekly points).
// Returns { steps: [{ at, from, to }], change } where change = holders now minus holders 4 weeks ago.
export function fourWeekSteps(t, asOfMs) {
  const s = t.series || { t: [], h: [] };
  const pts = s.t.map((d, i) => ({ t: Date.parse(d + 'T00:00:00Z'), v: s.h[i] })).filter(p => p.v > 0 && p.t <= asOfMs && p.t >= asOfMs - 4 * WEEK - 3600e3);
  const steps = [];
  for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].t - pts[i - 1].t - WEEK) <= 3600e3) steps.push({ at: dayOf(pts[i].t), from: pts[i - 1].v, to: pts[i].v });
  const change = pts.length >= 2 ? pts[pts.length - 1].v - pts[0].v : null;
  return { steps, change };
}
// A week of at least jumpRatio x the week before, from at least jumpMinPrev holders, inside the 4 weeks.
export function holderJump(t, asOfMs, th = THRESHOLDS) {
  const { steps } = fourWeekSteps(t, asOfMs);
  const jumps = steps.filter(x => x.from >= th.jumpMinPrev && x.to >= th.jumpRatio * x.from);
  return jumps.length ? jumps[jumps.length - 1] : null;
}
// The week that makes more than stepShareMax of the 4 week change (in the same direction), or null
export function oneWeekStepOf(t, asOfMs, th = THRESHOLDS) {
  const { steps, change } = fourWeekSteps(t, asOfMs);
  if (!change || !steps.length) return null;
  let best = null;
  for (const x of steps) if (!best || (x.to - x.from) * Math.sign(change) > (best.to - best.from) * Math.sign(change)) best = x;
  return (best.to - best.from) * Math.sign(change) > th.stepShareMax * Math.abs(change) ? best : null;
}
// true when one week makes more than stepShareMax of the 4 week change (in the same direction)
export const oneWeekStep = (t, asOfMs, th = THRESHOLDS) => !!oneWeekStepOf(t, asOfMs, th);

const byScore = (a, b) => b.score - a.score || b.holders.retention - a.holders.retention || b.holders.now - a.holders.now || (a.mint < b.mint ? -1 : 1);

// The four boards from token rows (all rows as of the same Monday).
export function rankBoards(tokens, asOfMs, th = THRESHOLDS) {
  const eligible = tokens.filter(t => t.eligible);
  const overallRows = eligible.filter(t => t.price.drawdown >= th.minDrawdown).sort(byScore);
  const overallPos = positions(overallRows);
  const divisions = {};
  const divisionPos = new Map();
  for (const name of DIVISION_NAMES) {
    const rows = overallRows.filter(t => t.division === name);
    divisions[name] = rows.map(t => t.mint);
    for (const [mint, p] of positions(rows)) divisionPos.set(mint, p);
  }
  const scatter = eligible.filter(t => t.holders.h4w != null && t.holders.h4w < 0)
    .sort((a, b) => a.holders.h4w - b.holders.h4w || (a.mint < b.mint ? -1 : 1)).map(t => t.mint);
  const growthAll = eligible.filter(t => t.holders.h4w != null && t.holders.h4w > 0 && t.price.p4w != null && t.price.p4w < 0);
  const since = asOfMs - 4 * WEEK;
  const spiking = t => (t._spikeTimes || []).some(x => x > since);
  const growth = growthAll.filter(t => !spiking(t) && !holderJump(t, asOfMs, th)).sort((a, b) => b.holders.h4w - a.holders.h4w || (a.mint < b.mint ? -1 : 1)).map(t => t.mint);
  const growthExcluded = growthAll.filter(t => spiking(t) || holderJump(t, asOfMs, th)).map(t => {
    if (spiking(t)) return { mint: t.mint, reason: 'spike', text: 'Holder count doubled in one week inside these 4 weeks, so the growth may be an airdrop or dust.' };
    const j = holderJump(t, asOfMs, th);
    return { mint: t.mint, reason: 'jump', at: j.at, text: `Holders went from ${int(j.from)} to ${int(j.to)} in the week to ${longDate(j.at)} (+${pct(j.to / j.from - 1)}%), so the growth may be an airdrop or dust.` };
  });
  // rows that stay on the board but whose gain is mostly one week of +10% or more: marked, not hidden
  const growthNotes = [];
  for (const m of growth) {
    const t = growthAll.find(x => x.mint === m);
    const s = oneWeekStepOf(t, asOfMs, th);
    if (s && s.to >= (1 + th.stepMarkMin) * s.from) growthNotes.push({ mint: m, reason: 'step', at: s.at, text: `Most of this 4 week gain came in one week: holders went from ${int(s.from)} to ${int(s.to)} in the week to ${longDate(s.at)} (+${pct(s.to / s.from - 1)}%), so it is a step, not a steady trend.` });
  }
  return { overall: overallRows.map(t => t.mint), overallPos, divisions, divisionPos, scatter, growth, growthExcluded, growthNotes };
}

// The overall positions of a published board file ({ mint: position }), for movement.
export function publishedPositions(board) {
  const out = {};
  if (!board || !board.boards || !board.tokens) return out;
  for (const m of board.boards.overall || []) { const t = board.tokens[m]; if (t && t.rank && t.rank.overall != null) out[m] = t.rank.overall; }
  return out;
}

// Everything that goes into the board JSON except source, universe and timestamps.
// entries: [{ meta, holders, prices }] or [{ meta, failed: true }]
// published: the board file of the week before, when there is one. Movement and the "new leader" test
// then compare with that published (and sealed) board, and a token that was not ranked on it is new.
// Without it, last week is rebuilt from the same series cut 7 days earlier.
export function assembleBoard(entries, asOfMs, th = THRESHOLDS, { published = null } = {}) {
  const build = at => {
    const tokens = [], notRanked = [];
    for (const e of entries) {
      if (e.failed) { notRanked.push({ mint: e.meta.mint, coinId: e.meta.id, symbol: e.meta.symbol, name: e.meta.name, reason: 'fetch_failed', text: NOT_RANKED_TEXT.fetch_failed }); continue; }
      const r = buildToken(e.meta, e.holders, e.prices, at, th);
      if (r.token) tokens.push(r.token); else notRanked.push(r.notRanked);
    }
    return { tokens, notRanked, boards: rankBoards(tokens, at, th) };
  };
  const cur = build(asOfMs);
  // the previous week, reconstructed from the same series truncated at asOf minus 7 days
  const prevAt = asOfMs - WEEK;
  const usePublished = !!(published && published.week === isoWeek(prevAt) && published.boards);
  const prev = usePublished ? null : build(prevAt);
  let prevPositions = {};
  if (usePublished) prevPositions = publishedPositions(published);
  else for (const [mint, p] of prev.boards.overallPos) prevPositions[mint] = p.pos;

  const tokenMap = {};
  for (const t of cur.tokens) {
    const o = cur.boards.overallPos.get(t.mint);
    const d = cur.boards.divisionPos.get(t.mint);
    t.rank = {
      overall: o ? o.pos : null, tied: o ? o.tied : false, division: d ? d.pos : null,
      move: o ? (prevPositions[t.mint] == null ? 'new' : prevPositions[t.mint] - o.pos) : null,
    };
    tokenMap[t.mint] = t;
  }

  const notRanked = [...cur.notRanked];
  const onOverall = new Set(cur.boards.overall);
  for (const t of cur.tokens) {
    if (onOverall.has(t.mint)) continue;
    const code = firstBlocking(t.flags);
    if (code) {
      const f = t.flags.find(x => x.code === code);
      notRanked.push({ mint: t.mint, coinId: t.coinId, symbol: t.symbol, name: t.name, reason: code, text: f.text });
    } else {
      notRanked.push({ mint: t.mint, coinId: t.coinId, symbol: t.symbol, name: t.name, reason: 'small_drawdown', text: NOT_RANKED_TEXT.small_drawdown });
    }
  }
  const reasonOrder = ['peak_after_spike', 'too_new', 'small', 'no_price', 'no_holder_data', 'fetch_failed', 'small_drawdown'];
  notRanked.sort((a, b) => reasonOrder.indexOf(a.reason) - reasonOrder.indexOf(b.reason) || String(a.symbol).localeCompare(String(b.symbol)) || (a.mint < b.mint ? -1 : 1));

  // headline (spec 5.5)
  const ranked = cur.boards.overall.map(m => tokenMap[m]);
  const leader = ranked[0] || null;
  const prevLeader = usePublished ? (published.boards.overall[0] || null) : (prev.boards.overall[0] || null);
  let headline;
  if (leader && leader.mint !== prevLeader) {
    headline = { kind: 'new_leader', text: headlineText.new_leader(leader), mint: leader.mint, previousLeader: prevLeader };
  } else {
    // a growth headline needs a real trend: 10% or more, at least 10,000 holders, and no single week
    // making most of the gain (the growth board already leaves out holder jumps)
    const g = cur.boards.growth.map(m => tokenMap[m]).find(t => t.holders.h4w >= 0.10 && t.holders.now >= th.headlineMinHolders && !oneWeekStep(t, asOfMs, th));
    if (g) headline = { kind: 'growth', text: headlineText.growth(g), mint: g.mint };
    // the same number one as last week: its story, not a median that belongs to no token
    else if (leader) headline = { kind: 'leader', text: headlineText.leader(leader), mint: leader.mint };
    else if (ranked.length) {
      const mr = median(ranked.map(t => t.holders.retention)), md = median(ranked.map(t => t.price.drawdown));
      headline = { kind: 'median', text: headlineText.median(mr, md), mint: null };
    } else headline = { kind: 'empty', text: 'No token is ranked this week.', mint: null };
  }

  // stat tiles: tokens tracked, median kept, biggest 4 week mover (no spike or holder jump inside the
  // 4 weeks, no single week making most of the change, at least 10,000 holders)
  const since = asOfMs - 4 * WEEK;
  const movers = cur.tokens.filter(t => t.eligible && t.holders.h4w != null && !(t._spikeTimes || []).some(x => x > since)
    && Math.abs(t.holders.h4w) >= th.formStep && !holderJump(t, asOfMs, th) && !oneWeekStep(t, asOfMs, th) && t.holders.now >= th.headlineMinHolders)
    .sort((a, b) => Math.abs(b.holders.h4w) - Math.abs(a.holders.h4w) || (a.mint < b.mint ? -1 : 1));
  const stats = {
    tracked: entries.length,
    withData: cur.tokens.length,
    eligible: cur.tokens.filter(t => t.eligible).length,
    ranked: ranked.length,
    medianRetention: ranked.length ? r4(median(ranked.map(t => t.holders.retention))) : null,
    medianDrawdown: ranked.length ? r4(median(ranked.map(t => t.price.drawdown))) : null,
    medianScore: ranked.length ? Math.round(median(ranked.map(t => t.score)) * 10) / 10 : null,
    biggestMover: movers[0] ? { mint: movers[0].mint, symbol: movers[0].symbol, h4w: movers[0].holders.h4w } : null,
  };

  return {
    headline, stats,
    boards: { overall: cur.boards.overall, divisions: cur.boards.divisions, scatter: cur.boards.scatter, growth: cur.boards.growth, growthExcluded: cur.boards.growthExcluded, growthNotes: cur.boards.growthNotes },
    previous: { week: isoWeek(prevAt), asOf: dayOf(prevAt), reconstructed: !usePublished, positions: prevPositions },
    tokens: tokenMap,
    notRanked,
  };
}

