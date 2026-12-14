// Shared test helpers: fixture loading (real CoinGecko answers recorded on 2026-12-07, no key inside),
// a temp folder, a small board built from the fixtures, and an in-memory Solana chain.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleBoard } from '../src/boards.mjs';
import { THRESHOLDS } from '../src/metrics.mjs';
import { base58Decode, base58Encode, MEMO_PROGRAM, COMPUTE_BUDGET_PROGRAM } from '../src/seal.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FIX = path.join(ROOT, 'test', 'fixtures');
export const fixture = name => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
export const holders = name => fixture(`${name}.holders.json`).body.data.attributes.token_holders_list;
export const prices = name => fixture(`${name}.prices.json`).body.prices;
export const ASOF = Date.parse('2026-12-07T00:00:00Z');

export function tmpDir(prefix = 'stk-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

export const META = {
  trump: { id: 'official-trump', mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', symbol: 'TRUMP', name: 'Official Trump', division: 'Meme', marketCap: 228443439 },
  bonk: { id: 'bonk', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', division: 'Meme', marketCap: 1 },
  wif: { id: 'dogwifcoin', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF', name: 'dogwifhat', division: 'Meme', marketCap: 1 },
  ray: { id: 'raydium', mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', division: 'DeFi', marketCap: 1 },
  bc: { id: 'bc-token', mint: 'BCNT4t3rv5Hva8RnUtJUJLnxzeFAabcYp8CghC1SmWin', symbol: 'BC', name: 'BCGame Coin', division: 'Other', marketCap: 1 },
  zbcn: { id: 'zebec-network', mint: 'ZBCNpuD7YMXzTHB2fhGkGi78MNsHGLRXUhRewNRm9RU', symbol: 'ZBCN', name: 'Zebec Network', division: 'DeFi', marketCap: 1 },
};
META.theros = { id: 'theros', mint: fixture('theros.holders.json').body.meta.token.address, symbol: 'THEROS', name: 'Theros', division: 'Other', marketCap: 1 };

// A board from the fixtures, as the report writes it (no concentration, fixed builtAt).
export function fixtureBoard() {
  const entries = Object.entries(META).map(([k, meta]) => ({ meta, holders: holders(k), prices: prices(k) }));
  const core = assembleBoard(entries, ASOF, THRESHOLDS);
  return JSON.parse(JSON.stringify({
    schema: 'stickiest/board@1', week: '2026-W50', asOf: '2026-12-07T00:00:00Z', builtAt: '2026-12-07T16:00:00Z',
    source: { name: 'CoinGecko', url: 'https://www.coingecko.com', endpoints: [] },
    universe: { rule: 'test', steps: [{ step: 'tracked', count: entries.length }] },
    thresholds: THRESHOLDS, ...core,
  }));
}

// decoding a wire transaction (independent of the builder)
function readCompact(buf, o) { let n = 0, shift = 0, b; do { b = buf[o++]; n |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80); return [n, o]; }
export function decodeTx(b64) {
  const buf = Buffer.from(b64, 'base64');
  let [nsig, o] = readCompact(buf, 0);
  const signature = buf.subarray(o, o + 64); o += 64 * nsig;
  const message = buf.subarray(o);
  let p = 3, n;
  [n, p] = readCompact(message, p);
  const keys = []; for (let i = 0; i < n; i++) { keys.push(base58Encode(message.subarray(p, p + 32))); p += 32; }
  const blockhash = base58Encode(message.subarray(p, p + 32)); p += 32;
  [n, p] = readCompact(message, p);
  const ixs = [];
  for (let i = 0; i < n; i++) {
    const program = message[p++];
    let na, nd;
    [na, p] = readCompact(message, p); const accounts = [...message.subarray(p, p + na)]; p += na;
    [nd, p] = readCompact(message, p); const data = message.subarray(p, p + nd); p += nd;
    ixs.push({ program, accounts, data });
  }
  return { nsig, sig: base58Encode(signature), signature, message, header: [...message.subarray(0, 3)], keys, blockhash, ixs, trailing: message.length - p };
}

// jsonParsed shape of a landed seal transaction, as getTransaction returns it
export function parsedTx({ signer, memo, slot = 1000, blockTime = 1796660000, err = null, extraProgram = null }) {
  const instructions = [
    { programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: '3' },
    { programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: '4' },
    { programId: MEMO_PROGRAM, program: 'spl-memo', parsed: memo },
  ];
  if (extraProgram) instructions.push({ programId: extraProgram, accounts: [], data: '' });
  return {
    slot, blockTime,
    meta: { err, fee: 7045, logMessages: [`Program log: Memo (len ${memo.length}): "${memo}"`] },
    transaction: { message: { accountKeys: [{ pubkey: signer, signer: true, writable: true }, { pubkey: COMPUTE_BUDGET_PROGRAM, signer: false }, { pubkey: MEMO_PROGRAM, signer: false }], instructions } },
  };
}

// An in-memory chain for the sealer: transactions sent are decoded, kept, and confirmed at once.
// network: the cluster this RPC claims to serve (its getGenesisHash answer).
export const GENESIS_HASH = { 'mainnet-beta': '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' };
export function fakeChain({ noSol = false, signerOverride = null, network = 'devnet' } = {}) {
  const txs = new Map();
  const calls = [];
  let slot = 5000;
  async function rpc(method, params) {
    calls.push(method);
    if (method === 'getGenesisHash') return GENESIS_HASH[network];
    if (method === 'getLatestBlockhash') return { value: { blockhash: base58Encode(Buffer.alloc(32, 7)), lastValidBlockHeight: 10_000 } };
    if (method === 'simulateTransaction') return noSol ? { value: { err: 'InvalidAccountForFee', logs: [], unitsConsumed: 0 } } : { value: { err: null, unitsConsumed: 66000 } };
    if (method === 'sendTransaction') {
      const d = decodeTx(params[0]);
      const memo = d.ixs[2].data.toString('utf8');
      txs.set(d.sig, parsedTx({ signer: signerOverride || d.keys[0], memo, slot: ++slot }));
      return d.sig;
    }
    if (method === 'getSignatureStatuses') { const t = txs.get(params[0][0]); return { value: [t ? { slot: t.slot, confirmationStatus: 'confirmed', err: null } : null] }; }
    if (method === 'getTransaction') return txs.get(params[0]) || null;
    if (method === 'getBlockHeight') return 100;
    throw new Error(`fake chain: unexpected ${method}`);
  }
  return { rpc, txs, calls };
}

export { base58Decode, base58Encode };
