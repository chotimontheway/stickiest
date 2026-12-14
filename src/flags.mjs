// Flags (spec 5.3). Never silent: every flag carries its code, a plain text reason and the dates.
// Thresholds were calibrated on a 90 token sample on 2026-12-07.
import { DAY, WEEK, dayOf, longDate } from './time.mjs';
import { THRESHOLDS, weeklySteps } from './metrics.mjs';
import { int, pct, pct1, times } from './text.mjs';
// prices in flag texts keep 3 significant digits, so two neighbouring days never print the same
import { usd as usd3 } from '../public/js/format.js';

// flags that keep a token off the ranked boards
export const BLOCKING = new Set(['too_new', 'small', 'peak_after_spike', 'no_price']);
const DATA_START = '2024-10-07'; // first point of holders_chart for old tokens

// When did the token launch? Normally at the first holder point with 100 or more holders. But CoinGecko's
// holder history starts on 7 Oct 2024 at the earliest, so when that first point IS the data start and
// the CoinGecko price history begins earlier, the token was already trading before the holder data:
// its launch is taken as the first price day (found on the 2026-W50 board: SAMO, listed in April 2021,
// read as "peaked in its launch week (7 Oct 2024)", and SANC's airdrop spike of 28 Oct 2024 fell inside
// a launch ramp it never had). Returns { t, fromPrice } or null when nothing reaches 100 holders.
export function launchOf(m) {
  if (m.liveIdx < 0) return null;
  const firstLiveT = m.H[m.liveIdx].t;
  const firstPriceT = m.P && m.P.length ? m.P[0].t : null;
  if (dayOf(firstLiveT) === DATA_START && firstPriceT != null && firstPriceT < firstLiveT) return { t: firstPriceT, fromPrice: true };
  return { t: firstLiveT, fromPrice: false };
}

// Spike and drop events from the weekly steps. Steps inside the launch ramp (the first
// launchRampWeeks weeks after launch) are not spikes: a new token's holder count grows fast.
export function events(m, th = THRESHOLDS) {
  const steps = weeklySteps(m.H);
  const launch = launchOf(m);
  let ramp;
  if (!launch) ramp = Infinity;
  else if (!launch.fromPrice) ramp = m.liveIdx + th.launchRampWeeks;
  else {
    // the last holder point inside the ramp; -1 when the ramp ended before the holder data starts
    const end = launch.t + th.launchRampWeeks * WEEK;
    ramp = m.H.findLastIndex(p => p.t <= end);
  }
  const spikes = steps
    .filter(s => s.i > ramp && s.prev >= th.spikeMinPrev && s.v >= th.spikeMultiple * s.prev)
    .map(s => ({ at: dayOf(s.t), t: s.t, from: s.prev, to: s.v, x: s.v / s.prev }));
  const drops = steps
    .filter(s => s.prev >= th.dropMinPrev && s.v <= th.dropRatio * s.prev)
    .map(s => ({ at: dayOf(s.t), t: s.t, from: s.prev, to: s.v, change: s.v / s.prev - 1 }));
  return { spikes, drops };
}

export const weeksAgoText = n => (n === 0 ? 'this week' : n === 1 ? '1 week ago' : `${n} weeks ago`);

// All flags of one token. m: computeMetrics result; asOfMs: the board's Monday.
export function computeFlags(m, asOfMs, th = THRESHOLDS) {
  const flags = [];
  const { spikes, drops } = events(m, th);
  const H = m.H;
  const peakT = H[m.pk].t;
  const firstLiveT = m.liveIdx >= 0 ? H[m.liveIdx].t : null;

  if (m.weeksLive < th.minWeeks) {
    flags.push({ code: 'too_new', text: `Only ${m.weeksLive} week${m.weeksLive === 1 ? '' : 's'} of holder history with at least ${th.liveHolders} holders; ${th.minWeeks} are needed to rank.`, at: firstLiveT != null ? dayOf(firstLiveT) : null, weeks: m.weeksLive });
  }
  if (m.holders.peak < th.minPeakHolders) {
    flags.push({ code: 'small', text: `The holder peak of ${int(m.holders.peak)} is below the ${int(th.minPeakHolders)} needed to rank.`, at: m.holders.peakAt });
  }
  if (!m.hasPrice) {
    flags.push({ code: 'no_price', text: 'CoinGecko has no daily price at 00:00 UTC in the window yet, so no price fall can be measured.', at: null });
  }
  if (spikes.length) {
    const s = spikes[spikes.length - 1];
    const more = spikes.length > 1 ? ` (${spikes.length} such weeks in total)` : '';
    // a jump before the peak that made a large share of it: the peak (and so kept) partly counts the
    // wallets that arrived in that one week, however long before the peak it came (review of
    // 2026-12-14: AURA's jump of 16 Jun 2025 made 49% of a peak set 47 weeks later)
    let share = '', peakShare = null;
    const before = spikes.filter(e => e.t <= peakT).map(e => ({ e, sh: (e.to - e.from) / m.holders.peak }));
    const big = before.reduce((a, b) => (a && a.sh >= b.sh ? a : b), null);
    if (big && big.sh >= th.spikeShareMark) {
      peakShare = Math.round(big.sh * 10000) / 10000;
      share = ` The jump of ${longDate(big.e.at)} added ${pct(big.sh)}% of the holder peak, so kept partly counts wallets that arrived in that one week.`;
    }
    flags.push({ code: 'spike', text: `Holders went from ${int(s.from)} to ${int(s.to)} in one week (${times(s.x)}x) on ${longDate(s.at)}${more}.${share}`, at: s.at, multiple: Math.round(s.x * 100) / 100, count: spikes.length, events: spikes.map(e => ({ at: e.at, from: e.from, to: e.to })), ...(peakShare != null ? { peakShare, peakShareAt: big.e.at } : {}) });
  }
  const tainting = spikes.filter(s => s.t <= peakT && peakT - s.t <= th.spikeLookbackWeeks * WEEK);
  if (tainting.length) {
    const s = tainting[tainting.length - 1];
    const weeks = Math.round((peakT - s.t) / WEEK);
    const when = weeks === 0 ? 'in the same week as' : `${weeks} week${weeks === 1 ? '' : 's'} after`;
    flags.push({ code: 'peak_after_spike', text: `The holder peak came ${when} a jump from ${int(s.from)} to ${int(s.to)} holders on ${longDate(s.at)}. That looks like an airdrop or dust, so this token is not ranked on retention.`, at: s.at, peakAt: m.holders.peakAt });
  }
  if (drops.length) {
    const d = drops[drops.length - 1];
    const weeksAgo = Math.round((asOfMs - d.t) / WEEK);
    const recent = weeksAgo >= 0 && weeksAgo <= 3;
    const more = drops.length > 1 ? ` (${drops.length} such weeks in total)` : '';
    flags.push({ code: 'sudden_drop', text: `Holders fell ${pct(d.change)}% in one week on ${longDate(d.at)}${recent ? `, ${weeksAgoText(weeksAgo)}` : ''}${more}. That is often dust accounts being closed.`, at: d.at, change: Math.round(d.change * 10000) / 10000, weeksAgo, recent, count: drops.length, events: drops.map(e => ({ at: e.at, from: e.from, to: e.to })) });
  }
  if (m.pk === 0 && dayOf(H[0].t) === DATA_START) {
    flags.push({ code: 'peak_at_window_start', text: `Holder data starts on ${longDate(DATA_START)} and the peak is that first point, so this token kept at most ${pct1(m.holders.retention)}%.`, at: DATA_START });
  }
  // the token traded before CoinGecko's holder data begins: the window (and the holder peak) start
  // at 7 Oct 2024, so a price high or a holder peak from before then is not counted
  if (m.liveIdx === 0 && dayOf(H[0].t) === DATA_START && m.P.length && m.P[0].t < H[0].t) {
    flags.push({ code: 'history_cut', text: `CoinGecko's holder data starts on ${longDate(DATA_START)}, and this token traded before that (its CoinGecko prices start on ${longDate(m.price.firstAt)}). So the window starts on ${longDate(DATA_START)}: kept is measured from the holder peak since then and the price fall from the high since then; earlier highs are not counted.`, at: DATA_START, priceFrom: m.price.firstAt });
  }
  if (m.P.length && firstLiveT != null && m.P[0].t - firstLiveT > th.priceShortDays * DAY) {
    const days = Math.round((m.P[0].t - firstLiveT) / DAY);
    flags.push({ code: 'price_short', text: `CoinGecko price history starts on ${longDate(m.price.firstAt)}, ${days} days after the holder data, so the price window starts there.`, at: m.price.firstAt });
  }
  // the coin has CoinGecko prices from well before this mint's holder data, and that data starts after
  // 7 Oct 2024 (so it is not the data start): most likely the coin moved to a new mint. The window
  // starts with the holder data, so the earlier prices are not counted (review of 2026-12-14: BELIEVE,
  // prices from 24 Jan 2025, holder data of its mint from 13 Oct 2025)
  if (m.P.length && dayOf(H[0].t) !== DATA_START && H[0].t - m.P[0].t > th.priceShortDays * DAY) {
    const days = Math.round((H[0].t - m.P[0].t) / DAY);
    flags.push({ code: 'price_before_holders', text: `CoinGecko prices for this coin start on ${longDate(m.price.firstAt)}, ${days} days before the holder data of this mint (${longDate(dayOf(H[0].t))}), which most likely means the coin moved to a new mint. So the window starts with the holder data (on ${longDate(m.price.windowStart)}): kept and the price fall are measured from then, and earlier highs are not counted.`, at: m.price.windowStart, priceFrom: m.price.firstAt, holdersFrom: dayOf(H[0].t) });
  }
  if (m.outliers && m.outliers.length) {
    const o = m.outliers.reduce((x, y) => (Math.max(y.v / y.before, y.before / y.v) > Math.max(x.v / x.before, x.before / x.v) ? y : x));
    const n = m.outliers.length;
    const above = o.v > o.before;
    const factor = above ? o.v / Math.max(o.before, o.after) : Math.min(o.before, o.after) / o.v;
    // a glitch can last up to 3 days in a row: "the day before" and "the day after" are then the days
    // just before and after that run of days
    const fx = `${(Math.floor(factor * 10) / 10).toFixed(1)}x ${above ? 'above' : 'below'}`;
    const example = (o.run || 1) > 1
      ? `${usd3(o.v)} on ${longDate(dayOf(o.t))}, one of ${o.run} such days in a row, ${fx} both the day before them, ${usd3(o.before)}, and the day after, ${usd3(o.after)}`
      : `${usd3(o.v)} on ${longDate(dayOf(o.t))}, ${fx} both the day before, ${usd3(o.before)}, and the day after, ${usd3(o.after)}`;
    flags.push({ code: 'price_outlier', text: `${n === 1 ? 'One daily CoinGecko price was' : `${n} daily CoinGecko prices were`} more than ${th.priceOutlierFactor} times away from the days around ${n === 1 ? 'it' : 'them'} and left out as glitches (for example ${example}).`, at: dayOf(o.t), count: n, points: m.outliers.map(p => ({ at: dayOf(p.t), value: Number(p.v.toPrecision(6)) })) });
  }
  if (m.priceStale) {
    flags.push({ code: 'price_stale', text: `CoinGecko has no daily price for the board date; the latest one, from ${longDate(m.priceNowAt)}, is used as the price now.`, at: m.priceNowAt });
  }
  if (m.stale) {
    flags.push({ code: 'stale', text: `Holder data last updated ${longDate(m.lastAt)}.`, at: m.lastAt });
  }
  const launch = launchOf(m);
  if (launch && peakT >= launch.t && peakT - launch.t <= th.launchPeakWeeks * WEEK) {
    const w = Math.round((peakT - launch.t) / WEEK);
    const when = w === 0 ? 'in its launch week' : `${w} week${w === 1 ? '' : 's'} after launch`;
    flags.push({ code: 'launch_peak', text: `Peaked ${when} (${longDate(m.holders.peakAt)}). Net counts cannot tell an airdrop from a launch rush, so this is not a penalty.`, at: m.holders.peakAt, weeksAfterLaunch: w });
  }
  return { flags, spikes, drops };
}

export const isEligible = flags => !flags.some(f => BLOCKING.has(f.code));
export const firstBlocking = flags => {
  // too new first: a token listed days ago has no daily price yet either, and its age is the real reason
  for (const code of ['too_new', 'no_price', 'small', 'peak_after_spike']) if (flags.some(f => f.code === code)) return code;
  return null;
};
