// Time base (spec 5.1): the board's asOf is the latest Monday 00:00 UTC at or before the run time that
// is at least one hour old, and the week label is the ISO week of that Monday.
export const DAY = 86400e3;
export const WEEK = 7 * DAY;

export const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
export const isoZ = ms => new Date(ms).toISOString().replace('.000Z', 'Z');
export const parseDay = s => Date.parse(String(s).slice(0, 10) + 'T00:00:00Z');

export function asOfFor(nowMs) {
  const t = nowMs - 3600e3;
  const d = new Date(t);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  return midnight - back * DAY;
}

// ISO 8601 week label, for example 2026-W50
export function isoWeek(ms) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY + 3 * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const firstThursday = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY + 3 * DAY;
  const week = 1 + Math.round((thursday - firstThursday) / WEEK);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

// The Monday 00:00 UTC that starts an ISO week label
export function mondayOfWeek(label) {
  const m = /^(\d{4})-W(\d{2})$/.exec(label);
  if (!m) return null;
  const year = +m[1], week = +m[2];
  const jan4 = Date.UTC(year, 0, 4);
  const monday1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
  const t = monday1 + (week - 1) * WEEK;
  return isoWeek(t) === label ? t : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "20 Jan 2025"
export function longDate(dayStr) {
  const t = parseDay(dayStr);
  if (!isFinite(t)) return String(dayStr);
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
