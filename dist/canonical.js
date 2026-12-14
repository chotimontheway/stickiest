// What a board seal covers. Shared by the report (which writes the board file), the sealer, the command
// line check (scripts/verify.mjs) and the browser Verify page, so all of them hash the same bytes.
// No DOM or Node imports: it runs unchanged in both. canonicalJson is copied from Rug Detective.

export const SEAL_PREFIX = 'stickiest/1';

// JSON with object keys sorted (UTF-16 code unit order) at every depth and no whitespace. Strings and
// numbers are written exactly as JSON.stringify writes them; undefined members are left out.
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (typeof value.toJSON === 'function') return canonicalJson(value.toJSON());
  if (Array.isArray(value)) return '[' + value.map(v => (v === undefined || typeof v === 'function' || typeof v === 'symbol' ? 'null' : canonicalJson(v))).join(',') + ']';
  const keys = Object.keys(value).filter(k => value[k] !== undefined && typeof value[k] !== 'function' && typeof value[k] !== 'symbol').sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

// The bytes a seal covers, as text (hash them as UTF-8): the whole board in canonical form.
export const sealedText = board => canonicalJson(board);

// SHA-256 as lowercase hex, with Web Crypto (browsers on https or localhost, and Node 20+).
export async function sha256Hex(text) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error('This browser cannot compute SHA-256 here (Web Crypto needs an https page)');
  const d = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}

// The memo text written on chain: "stickiest/1 board 2026-W50 sha256:<64 hex> prev:<signature or genesis>"
export function sealMemo({ week, sha256, prev }) {
  return `${SEAL_PREFIX} board ${week} sha256:${sha256} prev:${prev || 'genesis'}`;
}

export function parseSealMemo(text) {
  const m = String(text || '').trim().match(/^stickiest\/1 board (\d{4}-W\d{2}) sha256:([0-9a-f]{64}) prev:([1-9A-HJ-NP-Za-km-z]{64,90}|genesis)$/);
  return m ? { version: 1, week: m[1], sha256: m[2], prev: m[3] === 'genesis' ? null : m[3] } : null;
}
