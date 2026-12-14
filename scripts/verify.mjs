// Checks a weekly board against its seal on Solana. Anyone can run it; it needs no key:
//   node scripts/verify.mjs <week> [--site <URL>] [--rpc <URL>] [--wallet <project address>] [--cluster devnet|mainnet-beta]
// The board and the seal record come from the site (or from this folder's data/ without --site). The seal
// transaction and every earlier seal named by "prev" are read from a public Solana RPC directly, never
// through the site, and the report names the network that RPC says it serves (its genesis hash), so a
// devnet seal can never pass as a mainnet one. The signer must be the published project address
// (public/project.js, also in the README), never an address taken from the seal record or the site, so a
// tampered site cannot pass its own key off as the project's. Only node built-ins and public/ files are used.
// Structure copied from Rug Detective scripts/verify.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sealedText, parseSealMemo } from '../public/canonical.js';
import { PROJECT_SIGNER } from '../public/project.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
export const PUBLIC_RPC = { 'mainnet-beta': 'https://api.mainnet-beta.solana.com', devnet: 'https://api.devnet.solana.com', testnet: 'https://api.testnet.solana.com' };
export const GENESIS = {
  '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d': 'mainnet-beta',
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: 'devnet',
  '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY': 'testnet',
};
const isAddress = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const isSig = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s);
const isWeek = s => typeof s === 'string' && /^\d{4}-W\d{2}$/.test(s);
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const utc = t => (t ? new Date(t * 1000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : 'unknown time');
const host = u => { try { return new URL(u).host; } catch { return '?'; } };
const USAGE = 'Usage: node scripts/verify.mjs <week> [--site <URL>] [--rpc <URL>] [--wallet <project address>] [--cluster devnet|mainnet-beta]';

// memo, signer and programs of a seal transaction (jsonParsed), with the log line as a memo fallback
export function txFacts(tx) {
  const msg = (tx && tx.transaction && tx.transaction.message) || {};
  const keys = (msg.accountKeys || []).map(k => (typeof k === 'string' ? { pubkey: k } : k || {}));
  const signer = (keys.find(k => k.signer === true) || keys[0] || {}).pubkey || null;
  let memo = null;
  const programs = [];
  for (const ix of msg.instructions || []) {
    const pid = ix.programId || (Number.isInteger(ix.programIdIndex) && keys[ix.programIdIndex] ? keys[ix.programIdIndex].pubkey : null);
    programs.push(pid);
    if (memo == null && (pid === MEMO_PROGRAM || ix.program === 'spl-memo') && typeof ix.parsed === 'string') memo = ix.parsed;
  }
  if (memo == null) {
    for (const line of (tx && tx.meta && tx.meta.logMessages) || []) {
      const m = /^Program log: Memo \(len \d+\): "(.*)"$/.exec(line);
      if (m) { memo = m[1].replace(/\\(["\\])/g, '$1'); break; }
    }
  }
  return { memo, signer, programs, err: tx && tx.meta ? tx.meta.err : null };
}

export async function verifyBoard(week, {
  site = null, rpc = null, wallet = null, cluster = null, fetch = globalThis.fetch, out = console.log,
  boardsDir = path.join(ROOT, 'data', 'boards'), sealsDir = path.join(ROOT, 'data', 'seals'),
  sleep = ms => new Promise(r => setTimeout(r, ms)), maxChain = 200,
} = {}) {
  site = site ? site.replace(/\/+$/, '') : null;
  async function get(url, { raw = false } = {}) {
    for (let i = 0; i < 4; i++) {
      if (i) await sleep(1500 * i);
      let r;
      let buf;
      try {
        r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
        if (r.status === 429 || r.status >= 500) continue;
        // Vercel's Security Checkpoint answers a challenged address with an HTML page (403, header
        // X-Vercel-Mitigated), not JSON; say so plainly instead of failing on the JSON
        const hdr = k => (r.headers && typeof r.headers.get === 'function' ? r.headers.get(k) : null);
        if (hdr('x-vercel-mitigated')) return { status: r.status, body: null, blocked: true };
        if (r.status !== 200) return { status: r.status, body: null };
        if (/text\/html/i.test(hdr('content-type') || '')) return { status: r.status, body: null, html: true };
        // the body is read inside the try too: a connection that drops mid download is retried
        buf = Buffer.from(await r.arrayBuffer());
      } catch { continue; }
      if (raw) return { status: 200, body: buf };
      try { return { status: 200, body: JSON.parse(buf.toString('utf8')) }; } catch { return { status: 200, body: null }; }
    }
    return { status: 0, body: null };
  }
  async function call(url, method, params) {
    for (let i = 0; i < 6; i++) {
      if (i) await sleep(2000 * i);
      let body;
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
        if (r.status === 429 || r.status >= 500) continue;
        body = await r.json();
      } catch { continue; }
      if (body.error) {
        if (body.error.code === 429 || /rate limit|too many/i.test(body.error.message || '')) continue;
        throw new Error(`${method}: ${body.error.message}`);
      }
      return body.result;
    }
    throw new Error(`${method}: no answer from ${host(url)} after retries`);
  }

  // why a site answer has no data, in words
  const why = r => (r.blocked
    ? `HTTP ${r.status}: the host's Security Checkpoint is challenging this address, usually for a few minutes after a burst of requests. Wait and run it again, or run the check without --site against a local copy of the repository`
    : r.html ? `HTTP ${r.status}: an HTML page came back where JSON was expected` : `HTTP ${r.status || 'error'}`);

  let failed = false;
  const check = (ok, text) => { if (!ok) failed = true; out(`  ${ok ? 'PASS' : 'FAIL'}  ${text}`); return ok; };
  const info = text => out(`  info  ${text}`);
  out('Stickiest Communities seal check');
  out(`Week           ${week}`);

  // the board
  let board = null, from;
  if (site) {
    from = `${site}/api/boards/${week}/raw`;
    const r = await get(from, { raw: true });
    try { board = r.body ? JSON.parse(r.body.toString('utf8')) : null; } catch { board = null; }
    if (!board) out(`Board          not available from ${from} (${why(r)})`);
  } else {
    from = path.join(boardsDir, week + '.json');
    try { board = JSON.parse(fs.readFileSync(from, 'utf8')); } catch { out(`Board          no file at ${from}`); }
  }
  const hash = board ? sha256(Buffer.from(sealedText(board), 'utf8')) : null;
  if (board) {
    out(`Board from     ${from}`);
    out(`Board hash     sha256:${hash}`);
    out('               (canonical JSON of the whole board: keys sorted at every depth, no whitespace; see public/canonical.js)');
  }

  // the seal record
  let rec = null, recFrom;
  if (site) {
    recFrom = `${site}/api/seal/${week}`;
    const r = await get(recFrom);
    rec = r.status === 200 && r.body && isSig(r.body.signature) ? r.body : null;
    if (!rec) out(`Seal record    none from ${recFrom}${r.body && r.body.status ? ` (status ${r.body.status})` : r.blocked || r.html ? ` (${why(r)})` : ''}`);
  } else {
    for (const c of cluster ? [cluster] : ['mainnet-beta', 'devnet']) {
      const f = path.join(sealsDir, c, week + '.json');
      try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.status === 'confirmed') { rec = j; recFrom = f; break; } } catch { /* none */ }
    }
    if (!rec) out(`Seal record    no confirmed seal for ${week} under ${sealsDir}`);
  }
  if (rec && cluster && rec.cluster !== cluster) { out(`Seal record    the record is for ${rec.cluster}, not ${cluster}`); rec = null; }
  const recCluster = rec ? rec.cluster : (cluster || 'devnet');
  const rpcUrl = rpc || PUBLIC_RPC[recCluster] || PUBLIC_RPC.devnet;
  let network = null;
  try { network = GENESIS[await call(rpcUrl, 'getGenesisHash', [])] || null; } catch { network = null; }
  const expected = wallet || PROJECT_SIGNER;
  if (rec) out(`Seal record    ${recFrom} (cluster ${rec.cluster})`);
  out(`Project wallet ${expected}${wallet ? ' (from --wallet)' : ' (the published project address, also in the README)'}`);
  out(`Solana RPC     ${host(rpcUrl)} (serves ${network || 'an unknown network'}), read directly${site ? ', not through the site' : ''}`);
  if (network && network !== 'mainnet-beta') out(`Warning        Solana ${network} is a test network. A seal there shows the check works; only a mainnet-beta seal is a public record.`);
  out('');

  if (!board) { failed = true; out('FAIL  no board to check'); }
  if (board && board.week !== week) check(false, `the board file says week ${board.week}`);
  if (!rec) { failed = true; out(`FAIL  no confirmed seal for ${week}`); }
  if (rec && rec.signer !== expected) check(false, `the seal record names ${rec.signer || 'no signer'} as the signer, not the project wallet ${expected}`);
  if (rec && !network) check(false, `${host(rpcUrl)} did not say which network it serves`);
  if (rec && network && network !== rec.cluster) check(false, `the seal is presented as a Solana ${rec.cluster} seal, but ${host(rpcUrl)} serves ${network}`);

  let result = null;
  if (rec && network && network === rec.cluster && expected) {
    out(`Seal of ${week}: ${rec.signature}`);
    let tx = null;
    try { tx = await call(rpcUrl, 'getTransaction', [rec.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]); }
    catch (e) { check(false, `could not read the transaction: ${e.message}`); }
    if (tx === null && !failed) check(false, `transaction not found on Solana ${network}`);
    if (tx) {
      check(true, `transaction found on Solana ${network} in slot ${tx.slot}, ${utc(tx.blockTime)}`);
      const f = txFacts(tx);
      check(!f.err, f.err ? `the transaction failed on chain: ${JSON.stringify(f.err)}` : 'the transaction succeeded');
      const onlyMemo = f.programs.every(p => p === MEMO_PROGRAM || p === COMPUTE_BUDGET_PROGRAM);
      check(onlyMemo, onlyMemo ? 'the transaction holds only compute budget and memo instructions' : `the transaction calls other programs: ${f.programs.join(', ')}`);
      check(f.signer === expected, f.signer === expected ? `signed by the project wallet ${f.signer}` : `signed by ${f.signer}, not by the project wallet ${expected}`);
      const m = parseSealMemo(f.memo);
      if (check(!!m, m ? `memo format: ${f.memo}` : `memo is not a Stickiest seal: ${JSON.stringify(f.memo)}`)) {
        check(m.week === week, m.week === week ? 'memo names this week' : `memo names week ${m.week}`);
        if (hash) check(m.sha256 === hash, m.sha256 === hash ? `memo hash matches the board: sha256:${hash}` : `the board hashes to sha256:${hash}, the memo says sha256:${m.sha256}`);
        // with --site the record comes from /api/seal, where sha256 is the current board and
        // sealedSha256 is what the record says was sealed
        const recSha = rec.sealedSha256 ?? rec.sha256;
        if (recSha) check(recSha === m.sha256, recSha === m.sha256 ? 'memo hash matches the seal record' : `the seal record says sha256:${recSha}`);
        // walk the chain back to genesis
        let prev = m.prev, steps = 0, after = m.week;
        const seen = new Set([rec.signature]);
        while (prev && steps < maxChain) {
          steps++;
          if (seen.has(prev)) { check(false, `the chain loops at ${prev}`); break; }
          seen.add(prev);
          await sleep(200);
          let ptx = null;
          try { ptx = await call(rpcUrl, 'getTransaction', [prev, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]); } catch (e) { check(false, `could not read previous seal ${prev}: ${e.message}`); break; }
          if (!ptx) { check(false, `previous seal ${prev} not found on Solana ${network}`); break; }
          const pf = txFacts(ptx);
          const pm = parseSealMemo(pf.memo);
          const ok = !pf.err && !!pm && pf.signer === expected;
          check(ok, ok ? `previous seal ${prev}: week ${pm.week}, slot ${ptx.slot}, signed by the project wallet` : `previous seal ${prev} is not a valid seal by the project wallet`);
          if (!ok) break;
          // the chain runs forward in time: a previous seal is of an earlier week (or of the same week,
          // when a corrected board was sealed again)
          check(pm.week <= after, pm.week <= after ? `week ${pm.week} comes before ${after}` : `previous seal ${prev} is for week ${pm.week}, later than ${after}: the chain runs backwards`);
          after = pm.week;
          prev = pm.prev;
        }
        if (!prev) info(`the chain reaches genesis after ${steps} earlier seal${steps === 1 ? '' : 's'}`);
        else if (steps >= maxChain) info(`stopped after ${maxChain} earlier seals`);
      }
      result = { slot: tx.slot, blockTime: tx.blockTime };
    }
    out('');
  }
  if (!failed) {
    out(`Result: PASS. The ${week} board is byte for byte the one the project wallet sealed on Solana ${network} in slot ${result.slot} (${utc(result.blockTime)}).`);
    if (network !== 'mainnet-beta') out(`This is a ${network} seal: a test network, so this is not a mainnet record.`);
  } else out('Result: FAIL. See the lines marked FAIL above.');
  out('A seal proves the board was not edited after it was written to Solana. It does not make the data right.');
  return { ok: !failed, hash, network, cluster: rec ? rec.cluster : null, wallet: expected };
}

// command line
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = {}, pos = [];
  const bad = msg => { console.error(`${msg}\n${USAGE}`); process.exit(2); };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (['--site', '--rpc', '--wallet', '--cluster'].includes(a)) { if (!args[i + 1]) bad(`${a} needs a value`); opt[a.slice(2)] = args[++i]; }
    else if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
    else if (a.startsWith('-')) bad(`Unknown option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 1 || !isWeek(pos[0])) bad('Give one week, for example 2026-W50.');
  for (const k of ['site', 'rpc']) if (opt[k] && !/^https?:\/\/\S+$/.test(opt[k])) bad(`--${k} must be an http(s) URL`);
  if (opt.wallet && !isAddress(opt.wallet)) bad('--wallet must be a Solana address');
  if (opt.cluster && !PUBLIC_RPC[opt.cluster]) bad('--cluster must be mainnet-beta, devnet or testnet');
  const r = await verifyBoard(pos[0], opt);
  process.exitCode = r.ok ? 0 : 1;
}
