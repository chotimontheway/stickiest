import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { verifyBoard } from '../scripts/verify.mjs';
import { canonicalJson, sealMemo } from '../public/canonical.js';
import { boardHash } from '../src/seal.mjs';
import { fixtureBoard, tmpDir, parsedTx } from './helpers.mjs';
import { PROJECT_SIGNER } from '../public/project.js';

const WALLET = 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9';
const OTHER = 'FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z';
const SIG1 = '3yQkaejbPoW4ydAi8rVzhgeSucaZkN8pa1qbcUxj4VWGYt2D7GmTCnwtCViKtDSLBGMss5UMZV6AkA6cZP9xhYeW';
const SIG0 = '2CQFmncUfxrqZkKdmobB8iK9Cawka6Zd3x8wGHBemU7C9ny2W6UUjEzfvT5poZjJz1toDpMRtx67Vwuv6DBzik6W';
const GENESIS = { devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', 'mainnet-beta': '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' };

// a folder with the board and its devnet seal (chained to one earlier seal), and a fake RPC
// signer: the key that signed the transactions; recordSigner: the signer the seal record names
function setup({ signer = WALLET, recordSigner = WALLET, recordCluster = 'devnet', rpcNetwork = 'devnet', prevWeek = '2026-W49' } = {}) {
  const dir = tmpDir();
  const board = fixtureBoard();
  fs.mkdirSync(path.join(dir, 'boards'));
  fs.writeFileSync(path.join(dir, 'boards', '2026-W50.json'), canonicalJson(board));
  const sha = boardHash(board);
  const memo = sealMemo({ week: '2026-W50', sha256: sha, prev: SIG0 });
  fs.mkdirSync(path.join(dir, 'seals', recordCluster), { recursive: true });
  fs.writeFileSync(path.join(dir, 'seals', recordCluster, '2026-W50.json'), JSON.stringify({ week: '2026-W50', cluster: recordCluster, sha256: sha, prev: SIG0, signature: SIG1, slot: 1001, blockTime: 1796660000, signer: recordSigner, memo, status: 'confirmed' }));
  const txs = {
    [SIG1]: parsedTx({ signer, memo, slot: 1001 }),
    [SIG0]: parsedTx({ signer, memo: sealMemo({ week: prevWeek, sha256: 'aa'.repeat(32), prev: null }), slot: 900 }),
  };
  const fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const result = method === 'getGenesisHash' ? GENESIS[rpcNetwork] : method === 'getTransaction' ? txs[params[0]] || null : null;
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  // the test wallet stands in for the project wallet (as --wallet does for a fork)
  return { dir, board, fetch, opts: { boardsDir: path.join(dir, 'boards'), sealsDir: path.join(dir, 'seals'), fetch, sleep: async () => {}, wallet: WALLET } };
}

test('PASS on the board and its seal, walking prev back to genesis', async () => {
  const s = setup();
  try {
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, true, lines.join('\n'));
    assert.equal(r.network, 'devnet');
    assert.ok(lines.some(l => /PASS  memo hash matches the board/.test(l)));
    assert.ok(lines.some(l => /previous seal .* week 2026-W49/.test(l)));
    assert.ok(lines.some(l => /reaches genesis after 1 earlier seal/.test(l)));
    assert.ok(lines.some(l => /test network/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('FAIL when one number in the board changes', async () => {
  const s = setup();
  try {
    const b = JSON.parse(fs.readFileSync(path.join(s.dir, 'boards', '2026-W50.json'), 'utf8'));
    b.tokens[b.boards.overall[0]].holders.now += 1;
    fs.writeFileSync(path.join(s.dir, 'boards', '2026-W50.json'), canonicalJson(b));
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, false);
    assert.ok(lines.some(l => /FAIL  the board hashes to/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('FAIL on a wrong signer', async () => {
  const s = setup({ signer: OTHER });
  try {
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, false);
    assert.ok(lines.some(l => /FAIL  signed by FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z, not by the project wallet/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('FAIL when the record and the transactions are both signed by another key (a tampered site)', async () => {
  // the review case: an edited board sealed by another key, with a seal record that names that same key
  const s = setup({ signer: OTHER, recordSigner: OTHER });
  try {
    const lines = [];
    const { wallet, ...opts } = s.opts; // no --wallet: the published project address is the default
    const r = await verifyBoard('2026-W50', { ...opts, out: l => lines.push(l) });
    assert.equal(r.ok, false, lines.join('\n'));
    assert.equal(r.wallet, PROJECT_SIGNER);
    assert.ok(lines.some(l => l.includes(`Project wallet ${PROJECT_SIGNER} (the published project address`)));
    assert.ok(lines.some(l => /FAIL  the seal record names FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z as the signer, not the project wallet/.test(l)));
    assert.ok(lines.some(l => /FAIL  signed by FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z, not by the project wallet/.test(l)));
    assert.ok(!lines.some(l => /^Result: PASS/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('the published project signer is the address in the README', () => {
  assert.equal(PROJECT_SIGNER, '2ybWkr53nKbDwUeHcFFtZdyNkr3sdJRHPtLD4g71JRco');
  assert.ok(fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes(PROJECT_SIGNER));
});

test('FAIL on a devnet seal presented as mainnet', async () => {
  const s = setup({ recordCluster: 'mainnet-beta', rpcNetwork: 'devnet' });
  try {
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, false);
    assert.ok(lines.some(l => /presented as a Solana mainnet-beta seal, but .* serves devnet/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('FAIL when there is no seal yet', async () => {
  const s = setup();
  try {
    fs.rmSync(path.join(s.dir, 'seals'), { recursive: true, force: true });
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, false);
    assert.ok(lines.some(l => /no confirmed seal for 2026-W50/.test(l)));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});

test('FAIL when the previous seal is of a later week (a chain that runs backwards)', async () => {
  const s = setup({ prevWeek: '2026-W51' });
  try {
    const lines = [];
    const r = await verifyBoard('2026-W50', { ...s.opts, out: l => lines.push(l) });
    assert.equal(r.ok, false);
    assert.ok(lines.some(l => /FAIL  previous seal .* is for week 2026-W51, later than 2026-W50: the chain runs backwards/.test(l)), lines.join('\n'));
  } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
});
