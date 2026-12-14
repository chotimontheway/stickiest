// Board seals. After a weekly board is written, the project wallet writes one SPL Memo transaction
//   stickiest/1 board <week> sha256:<hash of the canonical board> prev:<previous seal signature or genesis>
// so anyone can check later that the board was not edited after that slot, and the seals form a chain.
//
// The transaction code is copied from Rug Detective src/seal.mjs (base58, makeSigner, sealMessage,
// buildSealTx, probeSealTx, makeRpc, sealFacts). The one message this file can build is
// [SetComputeUnitLimit, SetComputeUnitPrice, Memo]; there is no transfer code anywhere. The key comes
// only from SEAL_SECRET, stays inside a closure, and is never logged, returned or written.
//
// Records: data/seals/<cluster>/<week>.json, one per week and cluster. A devnet record is never read
// as a mainnet one: every lookup names its cluster.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, dirs } from './config.mjs';
import { isWeek, safeMessage, sleep as realSleep, addUsage, writeAtomic } from './util.mjs';
import { sealedText, sealMemo, parseSealMemo } from '../public/canonical.js';

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const CLUSTERS = ['mainnet-beta', 'devnet', 'testnet'];
export const PUBLIC_RPC = { 'mainnet-beta': 'https://api.mainnet-beta.solana.com', devnet: 'https://api.devnet.solana.com', testnet: 'https://api.testnet.solana.com' };
// which network an RPC serves, from getGenesisHash (read from the public RPCs, December 2026)
export const GENESIS = {
  '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet-beta',
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: 'devnet',
  '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY': 'testnet',
};
const BASE_FEE = 5000;            // lamports per signature
const PROBE_UNITS = 200_000;      // unit limit of the simulation that measures what the memo needs
const FALLBACK_UNITS = 150_000;
const UNIT_PRICE = 20_000;        // micro-lamports per unit on the first attempt (doubles per attempt)
const MAX_UNIT_PRICE = 400_000;
const MAX_ATTEMPTS = 4;

export const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
export const boardHash = board => sha256(Buffer.from(sealedText(board), 'utf8'));
export const isSha = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
export const isSignature = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s) && base58Decode(s).length === 64;

// base58 (Bitcoin alphabet, as Solana uses)
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ALPHA = new Map([...ALPHABET].map((c, i) => [c, BigInt(i)]));
export function base58Encode(bytes) {
  const b = Uint8Array.from(bytes);
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (let i = 0; i < b.length && b[i] === 0; i++) s = '1' + s;
  return s;
}
export function base58Decode(str) {
  if (typeof str !== 'string') throw new Error('not base58 text');
  let n = 0n;
  for (const ch of str) {
    const v = ALPHA.get(ch);
    if (v === undefined) throw new Error('not base58 text');
    n = n * 58n + v;
  }
  const out = [];
  while (n > 0n) { out.push(Number(n & 0xffn)); n >>= 8n; }
  for (let i = 0; i < str.length && str[i] === '1'; i++) out.push(0);
  return Buffer.from(out.reverse());
}

// ed25519 keys with node:crypto
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
const privateKeyFromSeed = seed => crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: 'der', type: 'pkcs8' });
const publicKeyOf = key => Buffer.from(crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32));
export const publicKeyFromSeed = seed => publicKeyOf(privateKeyFromSeed(Buffer.from(seed)));

// A signer from SEAL_SECRET: base58 of the 64 byte Solana secret key (seed, then public key) or the
// Solana CLI JSON array of the same 64 numbers. Error text never repeats the input.
export function makeSigner(secretText) {
  const text = String(secretText || '').trim();
  let bytes;
  if (text.startsWith('[')) {
    let arr;
    try { arr = JSON.parse(text); } catch { throw new Error('SEAL_SECRET is not a valid JSON array'); }
    if (!Array.isArray(arr) || !arr.every(x => Number.isInteger(x) && x >= 0 && x <= 255)) throw new Error('SEAL_SECRET is not an array of bytes');
    bytes = Buffer.from(arr);
  } else {
    try { bytes = base58Decode(text); } catch { throw new Error('SEAL_SECRET is not valid base58'); }
  }
  if (bytes.length !== 64) throw new Error(`SEAL_SECRET must hold 64 bytes (seed and public key), not ${bytes.length}`);
  const key = privateKeyFromSeed(bytes.subarray(0, 32));
  const publicKey = publicKeyOf(key);
  if (!publicKey.equals(bytes.subarray(32))) { bytes.fill(0); throw new Error('SEAL_SECRET: the public key does not match the seed'); }
  bytes.fill(0);
  const address = base58Encode(publicKey);
  return Object.freeze({
    address,
    publicKey: Buffer.from(publicKey),
    sign: message => crypto.sign(null, Buffer.from(message), key),
    toJSON: () => ({ address }),
    [Symbol.for('nodejs.util.inspect.custom')]: () => `Signer(${address})`,
  });
}

// the seal transaction, built by hand
function compactU16(n) {
  const out = [];
  for (;;) {
    const b = n & 0x7f;
    n >>>= 7;
    if (n) out.push(b | 0x80); else { out.push(b); return Buffer.from(out); }
  }
}
const key32 = (k, what) => {
  const b = Buffer.isBuffer(k) || k instanceof Uint8Array ? Buffer.from(k) : base58Decode(k);
  if (b.length !== 32) throw new Error(`${what} is not 32 bytes`);
  return b;
};

// Legacy message: account keys [payer (signer, writable), ComputeBudget (read only), Memo (read only)],
// then SetComputeUnitLimit, SetComputeUnitPrice and the memo instruction (accounts [payer]).
export function sealMessage({ payer, blockhash, unitLimit, unitPrice, memo }) {
  if (!Number.isInteger(unitLimit) || unitLimit <= 0 || unitLimit > 1_400_000) throw new Error('bad compute unit limit');
  if (!Number.isInteger(unitPrice) || unitPrice < 0) throw new Error('bad compute unit price');
  const memoBytes = Buffer.from(String(memo), 'utf8');
  if (memoBytes.length >= 566) throw new Error('memo too long');
  const limit = Buffer.alloc(5); limit[0] = 2; limit.writeUInt32LE(unitLimit, 1);
  const price = Buffer.alloc(9); price[0] = 3; price.writeBigUInt64LE(BigInt(unitPrice), 1);
  const ix = (program, accounts, data) => Buffer.concat([Buffer.from([program]), compactU16(accounts.length), Buffer.from(accounts), compactU16(data.length), data]);
  return Buffer.concat([
    Buffer.from([1, 0, 2]), // one signature, no read-only signer, two read-only programs
    compactU16(3), key32(payer, 'payer'), key32(COMPUTE_BUDGET_PROGRAM, 'program'), key32(MEMO_PROGRAM, 'program'),
    key32(blockhash, 'blockhash'),
    compactU16(3),
    ix(1, [], limit),
    ix(1, [], price),
    ix(2, [0], memoBytes),
  ]);
}
export const wireTransaction = (signature, message) => Buffer.concat([compactU16(1), Buffer.from(signature), Buffer.from(message)]);

export function buildSealTx(signer, { blockhash, unitLimit, unitPrice, memo }) {
  const message = sealMessage({ payer: signer.publicKey, blockhash, unitLimit, unitPrice, memo });
  const signature = signer.sign(message);
  const wire = wireTransaction(signature, message);
  if (wire.length > 1232) throw new Error('the seal transaction is larger than a Solana packet');
  return { sig: base58Encode(signature), base64: wire.toString('base64'), bytes: wire.length };
}
// The simulated copy: the same message with an all-zero signature (sigVerify false), so it measures the
// compute units but can never be broadcast as a second seal.
export function probeSealTx(payer, { blockhash, unitPrice, memo }) {
  return wireTransaction(Buffer.alloc(64), sealMessage({ payer, blockhash, unitLimit: PROBE_UNITS, unitPrice, memo })).toString('base64');
}
export const feeLamports = (unitLimit, unitPrice) => BASE_FEE + Math.ceil(unitLimit * unitPrice / 1e6);
// The most one seal can cost: only one attempt can land (a retry is sent only after the previous one
// expired), at the highest unit price and the probe's unit limit.
export function maxSealFee(unitPrice = UNIT_PRICE) {
  let max = 0;
  for (let a = 0; a < MAX_ATTEMPTS; a++) max = Math.max(max, feeLamports(PROBE_UNITS, Math.min(MAX_UNIT_PRICE, unitPrice * 2 ** a)));
  return max;
}
// The prev a new seal of this week would name: a re-seal of a confirmed week points at that week's old
// seal (or the last one in its history); otherwise the newest confirmed seal on the cluster.
export function plannedPrev(existing, latest) {
  if (existing && existing.status === 'confirmed') return existing.signature;
  const h = existing && existing.history;
  if (h && h.length) return h[h.length - 1].signature;
  return latest ? latest.signature : null;
}

// JSON-RPC
export class RpcError extends Error {
  constructor(msg, { transport = false, code = null } = {}) { super(msg); this.transport = transport; this.code = code; }
}
export function makeRpc(url, { timeoutMs = 20000, retries = 2, sleep = realSleep, fetch = globalThis.fetch } = {}) {
  return async function rpc(method, params) {
    let last = null, maybeSent = false;
    for (let i = 0; i <= retries; i++) {
      if (i) await sleep(1000 * i);
      let r;
      try {
        r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) { last = new RpcError(`${method}: ${e && e.name === 'TimeoutError' ? 'timed out' : 'network error'}`, { transport: true }); maybeSent = true; continue; }
      addUsage('rpc');
      if (r.status === 429) { last = new RpcError(`${method}: HTTP 429`, { transport: true }); continue; }
      if (r.status >= 500) { last = new RpcError(`${method}: HTTP ${r.status}`, { transport: true }); maybeSent = true; continue; }
      let body;
      try { body = await r.json(); } catch { last = new RpcError(`${method}: the answer was not JSON (HTTP ${r.status})`, { transport: true }); maybeSent = true; continue; }
      if (body && body.error) {
        const msg = String(body.error.message || 'error');
        if (body.error.code === 429 || /rate limit|too many requests/i.test(msg)) { last = new RpcError(`${method}: rate limited`, { transport: true }); continue; }
        throw new RpcError(`${method}: ${msg}`, { code: body.error.code, transport: maybeSent });
      }
      return body ? body.result : null;
    }
    throw last;
  };
}

export function sealRpcUrl(cluster = config.sealCluster) {
  if (config.sealRpcUrl) return config.sealRpcUrl;
  if (cluster !== 'mainnet-beta') return PUBLIC_RPC[cluster] || PUBLIC_RPC.devnet;
  if (config.heliusKey) return `https://mainnet.helius-rpc.com/?api-key=${config.heliusKey}`;
  return PUBLIC_RPC['mainnet-beta'];
}

// reading a seal transaction
function memoFromLogs(logs) {
  for (const line of logs || []) {
    const m = /^Program log: Memo \(len \d+\): "(.*)"$/.exec(String(line));
    if (m) return m[1].replace(/\\(["\\'])/g, '$1');
  }
  return null;
}
// The facts a seal check needs from a getTransaction result (jsonParsed or json encoding).
export function sealFacts(tx) {
  const msg = (tx && tx.transaction && tx.transaction.message) || {};
  const keys = (msg.accountKeys || []).map(k => (typeof k === 'string' ? { pubkey: k } : k || {}));
  const signerKey = keys.find(k => k.signer === true) || keys[0] || null;
  let memo = null;
  const programs = [];
  for (const ix of msg.instructions || []) {
    const pid = ix.programId || (Number.isInteger(ix.programIdIndex) && keys[ix.programIdIndex] ? keys[ix.programIdIndex].pubkey : null);
    programs.push(pid);
    if (memo != null || (pid !== MEMO_PROGRAM && ix.program !== 'spl-memo')) continue;
    if (typeof ix.parsed === 'string') { memo = ix.parsed; continue; }
    if (typeof ix.data === 'string') { try { memo = base58Decode(ix.data).toString('utf8'); } catch { /* fall back to the log line */ } }
  }
  if (memo == null) memo = memoFromLogs(tx && tx.meta && tx.meta.logMessages);
  return {
    memo,
    signer: signerKey ? signerKey.pubkey || null : null,
    programs,
    slot: tx && Number.isFinite(tx.slot) ? tx.slot : null,
    blockTime: tx && Number.isFinite(tx.blockTime) ? tx.blockTime : null,
    err: (tx && tx.meta && tx.meta.err) || null,
    fee: tx && tx.meta && Number.isFinite(tx.meta.fee) ? tx.meta.fee : null,
  };
}

// an unfunded fee payer: AccountNotFound on older nodes, InvalidAccountForFee on Agave 4.x
const NO_SOL = /AccountNotFound|InvalidAccountForFee|InsufficientFunds|no record of a prior credit|may not be used to pay transaction fees/i;
export const NO_SOL_TEXT = 'the project wallet has no SOL for the fee';
const errText = e => (typeof e === 'string' ? e : JSON.stringify(e));

// seal records
export const sealDir = (cluster, dir = dirs.seals) => path.join(dir, cluster);
export function readSeal(cluster, week, dir = dirs.seals) {
  if (!CLUSTERS.includes(cluster) || !isWeek(week)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(sealDir(cluster, dir), week + '.json'), 'utf8')); } catch { return null; }
}
export function listSeals(cluster, dir = dirs.seals) {
  let files = [];
  try { files = fs.readdirSync(sealDir(cluster, dir)).filter(f => /^\d{4}-W\d{2}\.json$/.test(f)).sort(); } catch { return []; }
  return files.map(f => readSeal(cluster, f.slice(0, -5), dir)).filter(Boolean);
}
// the newest confirmed seal on a cluster (by week); with `before`, the newest one of an earlier week,
// so a week's seal never points at a later week's seal (the chain always runs forward in time)
export function latestConfirmed(cluster, dir = dirs.seals, { before = null } = {}) {
  const all = listSeals(cluster, dir).filter(s => s.status === 'confirmed' && s.signature && (!before || String(s.week) < before));
  return all.length ? all[all.length - 1] : null;
}
// confirmed seals of weeks later than `week` on a cluster (sealing `week` now would fork the chain)
export function laterConfirmed(cluster, week, dir = dirs.seals) {
  return listSeals(cluster, dir).filter(s => s.status === 'confirmed' && s.signature && String(s.week) > week);
}
// the seal shown for a week: a confirmed mainnet seal first, then devnet, then a pending one
export function sealForWeek(week, dir = dirs.seals) {
  for (const c of ['mainnet-beta', 'devnet']) { const s = readSeal(c, week, dir); if (s && s.status === 'confirmed') return s; }
  for (const c of ['mainnet-beta', 'devnet']) { const s = readSeal(c, week, dir); if (s) return s; }
  return null;
}
// The seal to show for one board, given the hash of the board as it is now. Only a confirmed seal of
// exactly this hash counts as sealed. A confirmed seal of an earlier build of the week (the board was
// rebuilt with --force and not sealed again yet) comes back with status 'superseded', so no page, card,
// thread or cache header calls the corrected board sealed. Then a pending seal; otherwise null.
export function sealForBoard(week, sha, dir = dirs.seals) {
  const recs = ['mainnet-beta', 'devnet'].map(c => readSeal(c, week, dir)).filter(Boolean);
  const ok = recs.find(r => r.status === 'confirmed' && r.sha256 === sha);
  if (ok) return ok;
  const pending = recs.find(r => r.status !== 'confirmed' && r.sha256 === sha) || null;
  const old = recs.find(r => r.status === 'confirmed');
  if (old) return { ...old, status: 'superseded', currentSha256: sha };
  return pending;
}
export const isSealedBoard = (rec, sha) => !!(rec && rec.status === 'confirmed' && rec.sha256 === sha);

// Which network an RPC serves, from its genesis hash; null when the hash is not a known cluster.
export async function rpcNetwork(call) {
  const h = await call('getGenesisHash', []);
  return GENESIS[h] || null;
}

export const anySeal = (week, dir = dirs.seals) => CLUSTERS.some(c => { const s = readSeal(c, week, dir); return s && s.status === 'confirmed'; });
// a seal transaction of this week that was sent (its signature is on disk) but not confirmed yet: the
// board must not be rebuilt under it, or the transaction could land later as a seal of a board that no
// longer exists (review of 2026-12-14)
export const pendingSeal = (week, dir = dirs.seals) => {
  for (const c of CLUSTERS) { const s = readSeal(c, week, dir); if (s && s.status === 'pending' && s.signature) return s; }
  return null;
};

// Seal one board on one cluster. Returns the record. Steps: refuse if unchanged; settle a pending
// transaction first (never a blind second send); simulate; sign; save the signature; send; confirm.
export async function sealBoard({
  week, board, cluster = config.sealCluster, secret = config.sealSecret, rpc = null, dir = dirs.seals,
  sleep = realSleep, now = Date.now, confirmMs = 90e3, pollMs = 2000, rebroadcastMs = 10e3, unitPrice = UNIT_PRICE, log = console.log,
} = {}) {
  if (!isWeek(week)) throw new Error('bad week');
  if (!CLUSTERS.includes(cluster)) throw new Error('bad cluster');
  const signer = makeSigner(secret);
  const call = rpc || makeRpc(sealRpcUrl(cluster), { sleep });
  const file = path.join(sealDir(cluster, dir), week + '.json');
  const hash = boardHash(board);
  const save = rec => writeAtomic(file, JSON.stringify(rec, null, 1));
  const existing = readSeal(cluster, week, dir);
  if (existing && existing.status === 'confirmed' && existing.sha256 === hash) return { ...existing, unchanged: true };
  // the record is filed under `cluster`, so the RPC must serve that cluster (SEAL_RPC_URL is one URL for
  // every cluster: a devnet RPC left in .env must never produce a record filed as mainnet-beta)
  let network;
  try { network = await rpcNetwork(call); } catch (e) { throw new Error(`could not ask the sealing RPC which network it serves: ${safeMessage(e)}`); }
  if (network !== cluster) throw new Error(`the sealing RPC serves ${network || 'an unknown network'}, not ${cluster}; check SEAL_RPC_URL. Nothing was sent.`);

  const statusOf = async sig => {
    const r = await call('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]);
    return (r && Array.isArray(r.value) && r.value[0]) || null;
  };
  const landed = st => st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized');
  async function confirm(rec) {
    const tx = await call('getTransaction', [rec.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]).catch(() => null);
    const f = tx ? sealFacts(tx) : null;
    Object.assign(rec, { status: 'confirmed', slot: f ? f.slot : rec.slot, blockTime: f ? f.blockTime : null, fee: f && f.fee != null ? f.fee : rec.fee, sealedAt: new Date(now()).toISOString() });
    delete rec.tx; delete rec.lastValidBlockHeight; delete rec.error;
    save(rec);
    return rec;
  }
  // wait for a sent transaction: 'done', 'expired' (can never land) or 'timeout'
  async function settle(rec, deadline) {
    let lastSend = now();
    for (;;) {
      const st = await statusOf(rec.signature).catch(() => null);
      if (landed(st) && !st.err) { await confirm(rec); return 'done'; }
      if (landed(st)) { rec.error = `the transaction failed on chain: ${errText(st.err)}`; return 'expired'; }
      if (!st) {
        const height = await call('getBlockHeight', [{ commitment: 'confirmed' }]).catch(() => null);
        if (height != null && height > rec.lastValidBlockHeight && !(await statusOf(rec.signature).catch(() => null))) return 'expired';
      }
      if (now() >= deadline) return 'timeout';
      if (rec.tx && now() - lastSend >= rebroadcastMs) { lastSend = now(); await call('sendTransaction', [rec.tx, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(() => null); }
      await sleep(pollMs);
    }
  }

  // a pending record from an earlier run goes first, whatever board it seals: a transaction for an
  // earlier build of this week that lands is a valid seal, so it must be recorded (and chained to)
  // before a new one is signed (review of 2026-12-14)
  if (existing && existing.status === 'pending' && existing.signature) {
    const r = await settle(existing, now() + confirmMs);
    if (existing.sha256 === hash && (r === 'done' || r === 'timeout')) return existing;
    if (r === 'timeout') throw new Error(`an earlier seal transaction of ${week} (${existing.signature}, for another build of the board) is not settled yet. Nothing new was sent; run npm run seal again later.`);
    // 'done': that seal is confirmed now and goes into the history and the chain below; 'expired': it
    // can never land
  }

  const history = existing ? [...(existing.history || []), ...(existing.status === 'confirmed' ? [{ sha256: existing.sha256, signature: existing.signature, slot: existing.slot, blockTime: existing.blockTime, prev: existing.prev }] : [])] : [];
  // chain: a re-seal of a confirmed week points at that week's old seal; otherwise the newest confirmed
  // seal of an earlier week
  const prev = plannedPrev(existing, latestConfirmed(cluster, dir, { before: week }));
  const memo = sealMemo({ week, sha256: hash, prev });
  const rec = { week, cluster, sha256: hash, prev, signature: null, slot: null, blockTime: null, signer: signer.address, memo, status: 'pending', attempts: 0, fee: null, createdAt: new Date(now()).toISOString(), ...(history.length ? { history } : {}) };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const price = Math.min(MAX_UNIT_PRICE, unitPrice * 2 ** attempt);
    const bh = await call('getLatestBlockhash', [{ commitment: 'confirmed' }]);
    const { blockhash, lastValidBlockHeight } = (bh && bh.value) || {};
    if (!blockhash || !Number.isFinite(lastValidBlockHeight)) throw new Error('no recent blockhash from the RPC');
    const sim = await call('simulateTransaction', [probeSealTx(signer.publicKey, { blockhash, unitPrice: price, memo }), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
    const value = (sim && sim.value) || {};
    if (value.err) {
      const e = errText(value.err) + ' ' + (value.logs || []).join(' ');
      throw new Error(NO_SOL.test(e) ? `${NO_SOL_TEXT} (${signer.address} on ${cluster})` : `simulation failed: ${errText(value.err)}`);
    }
    const used = Number(value.unitsConsumed);
    const unitLimit = used > 0 ? Math.min(PROBE_UNITS, Math.ceil(used * 1.15) + 1000) : FALLBACK_UNITS;
    const tx = buildSealTx(signer, { blockhash, unitLimit, unitPrice: price, memo });
    Object.assign(rec, { signature: tx.sig, tx: tx.base64, lastValidBlockHeight, attempts: attempt + 1, unitLimit, unitPrice: price, fee: feeLamports(unitLimit, price) });
    save(rec); // the signature is on disk before anything is sent
    try {
      await call('sendTransaction', [tx.base64, { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' }]);
    } catch (e) {
      if (!e.transport) { rec.error = safeMessage(e); save(rec); if (NO_SOL.test(e.message)) throw new Error(`${NO_SOL_TEXT} (${signer.address} on ${cluster})`); throw e; }
    }
    log(`[seal] sent ${tx.sig} on ${cluster}, waiting for confirmation`);
    const r = await settle(rec, now() + confirmMs);
    if (r === 'done') return rec;
    if (r === 'timeout') { rec.error = 'not confirmed yet; run npm run seal again to check'; save(rec); return rec; }
    rec.error = rec.error || 'the blockhash expired before the transaction was confirmed';
    save(rec);
  }
  return rec;
}

// GET /api/seal/:week: the stored record plus a chain check, cached 10 minutes, at most 1 read a second.
// deadlineMs: the whole chain read (network check, then the transaction) answers within this time, so
// a slow or hung RPC gets the app's own "Could not reach Solana" answer, well inside the 15 second
// limit of the Vercel function, instead of a platform timeout. A read that finishes later still fills
// the cache for the next request.
export function createSealChecker({ dir = dirs.seals, rpcFor = c => makeRpc(c === 'mainnet-beta' && !config.sealRpcUrl ? PUBLIC_RPC['mainnet-beta'] : sealRpcUrl(c), { timeoutMs: 5000, retries: 1 }), now = Date.now, ttlMs = 10 * 60e3, deadlineMs = 10e3 } = {}) {
  const cache = new Map();
  const networks = new Map(); // cluster -> network its RPC serves (asked once per process)
  const inflight = new Map(); // cluster:signature -> the promise of the chain read in progress
  let lastRead = 0;
  // one chain read: the network the RPC serves, then the transaction; the answer is cached (a failure
  // to reach the RPC is not)
  async function readChain(rec, key) {
    let chain;
    try {
      const call = rpcFor(rec.cluster);
      // the RPC must serve the cluster the record names, or a devnet transaction would read as mainnet
      if (!networks.has(rec.cluster)) networks.set(rec.cluster, await rpcNetwork(call));
      const network = networks.get(rec.cluster);
      if (network !== rec.cluster) {
        networks.delete(rec.cluster);
        chain = { ok: false, error: `The seal RPC serves ${network || 'an unknown network'}, not ${rec.cluster}, so this seal cannot be checked here.`, network, wrongNetwork: true };
        cache.set(key, { at: now(), chain });
        return chain;
      }
      const tx = await call('getTransaction', [rec.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]);
      if (!tx) chain = { ok: false, error: `Transaction not found on ${rec.cluster}` };
      else {
        const f = sealFacts(tx);
        const m = parseSealMemo(f.memo);
        chain = { ok: !f.err && !!m && f.signer === rec.signer, memo: f.memo, signer: f.signer, slot: f.slot, blockTime: f.blockTime, err: f.err, sha256: m ? m.sha256 : null, week: m ? m.week : null };
      }
      cache.set(key, { at: now(), chain });
    } catch (e) {
      chain = { ok: false, error: 'Could not reach Solana right now; the hash is still checkable with the CLI.', detail: safeMessage(e) };
    }
    return chain;
  }
  return async function checkSeal(week, boardSha) {
    const rec = boardSha ? sealForBoard(week, boardSha, dir) : sealForWeek(week, dir);
    if (!rec) return { week, status: 'unsealed', cluster: null, signature: null, memo: null, memoMatches: null, slot: null, blockTime: null, signer: null, sha256: boardSha || null };
    // superseded: a seal of an earlier build of this week; the board was rebuilt and not sealed again yet
    const status = rec.status === 'superseded' ? 'superseded' : rec.status !== 'confirmed' ? 'pending' : rec.cluster === 'mainnet-beta' ? 'sealed' : 'pending_mainnet';
    const base = { week, status, cluster: rec.cluster, signature: rec.signature, memo: rec.memo, sealedSha256: rec.sha256, sha256: boardSha || null, slot: rec.slot, blockTime: rec.blockTime, signer: rec.signer, prev: rec.prev || null, memoMatches: null, chain: null };
    if (rec.status !== 'confirmed' || !rec.signature) return base;
    const key = rec.cluster + ':' + rec.signature;
    const hit = cache.get(key);
    let chain;
    // A read already running for this seal is shared: every request for it waits for the same answer
    // (review of 2026-12-14: two people opening the Verify page together got one MATCH and one "too many
    // seal checks", and a request a second later started a duplicate read). The 1 read a second limit
    // applies to new reads only.
    if (hit && now() - hit.at < ttlMs) chain = hit.chain;
    else if (inflight.has(key)) chain = await inflight.get(key);
    else if (now() - lastRead < 1000) chain = hit ? hit.chain : { ok: false, error: 'Too many seal checks right now; please try again in a few seconds' };
    else {
      lastRead = now();
      let timer;
      const late = new Promise(resolve => { timer = setTimeout(() => resolve({ ok: false, error: 'Could not reach Solana right now; the hash is still checkable with the CLI.', detail: 'deadline' }), deadlineMs); });
      const read = readChain(rec, key).finally(() => inflight.delete(key));
      const p = Promise.race([read, late]).finally(() => clearTimeout(timer));
      inflight.set(key, p);
      chain = await p;
    }
    if (chain && chain.wrongNetwork) return { ...base, status: 'unverified', chain, memoMatches: null };
    const memoMatches = chain && chain.sha256 ? chain.sha256 === boardSha && chain.week === week : null;
    return { ...base, chain, memoMatches };
  };
}

export { parseSealMemo, sealMemo };
