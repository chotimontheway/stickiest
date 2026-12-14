import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import {
  makeSigner, sealMessage, buildSealTx, publicKeyFromSeed, base58Encode, feeLamports, sealBoard, readSeal,
  latestConfirmed, boardHash, sealFacts, MEMO_PROGRAM, COMPUTE_BUDGET_PROGRAM, createSealChecker,
  sealForBoard, isSealedBoard,
} from '../src/seal.mjs';
import { weekEntry } from '../src/export.mjs';
import { sealBadge } from '../public/js/views.js';
import { buildThread } from '../src/thread.mjs';
import { sealMemo, parseSealMemo } from '../public/canonical.js';
import { decodeTx, fakeChain, fixtureBoard, tmpDir, parsedTx } from './helpers.mjs';

// Fake test key (seed = 32 bytes of 0x01) and the @solana/web3.js 1.99.0 golden vectors recorded for
// Rug Detective's identical transaction builder (copied from its test/seal.test.mjs).
const G = {
  publicKey: 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9',
  secretBase58: '2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6iuCXagjUCKEQF21awZnUGxmwD4m9vGXuC3qieHXJQHAcT',
  secretJson: '[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,138,136,227,221,116,9,241,149,253,82,219,45,60,186,93,114,202,103,9,191,29,148,18,27,243,116,136,1,180,15,111,92]',
  blockhash: 'Cs8KY3PiWrCMAytMsBRQo8EdGbticVtdvufLnb2UhXh',
  web3: {
    memo: 'rugdetective/1 FyGDTJSS1U6F3kgiAxZZAppF1XyzoByg4gTPMcADpump proven sha256:0c137e47ca69794f600ee48af717c2dded23ee29265d2ca9e887c0c4f3f15045 prev:-',
    units: 23456, microLamports: 20000,
    txBase64: 'ATvZRvLdAm523rlzMO6YwBEr+PWP8LaKYHHEDv1YNKTR/hmM49RH1KChzRIyR6Iom7K62gJdekd4WoR6ymJK3AMBAAIDiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1wDBkZv5SEXMv/srbpyw5vnvIzlu8X3EmssQ5s6QAAAAAVKU1qZKSEGTSTocWDaOHx8NbXdvJK7geQfqEBBBUSNAwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dwDAQAFAqBbAAABAAkDIE4AAAAAAAACAQCRAXJ1Z2RldGVjdGl2ZS8xIEZ5R0RUSlNTMVU2RjNrZ2lBeFpaQXBwRjFYeXpvQnlnNGdUUE1jQURwdW1wIHByb3ZlbiBzaGEyNTY6MGMxMzdlNDdjYTY5Nzk0ZjYwMGVlNDhhZjcxN2MyZGRlZDIzZWUyOTI2NWQyY2E5ZTg4N2MwYzRmM2YxNTA0NSBwcmV2Oi0=',
  },
  // a board memo with the same builder (golden value recorded from this code on 2026-12-07)
  board: {
    memo: 'stickiest/1 board 2026-W50 sha256:0c137e47ca69794f600ee48af717c2dded23ee29265d2ca9e887c0c4f3f15045 prev:genesis',
    units: 77000, microLamports: 20000,
    sig: '3yQkaejbPoW4ydAi8rVzhgeSucaZkN8pa1qbcUxj4VWGYt2D7GmTCnwtCViKtDSLBGMss5UMZV6AkA6cZP9xhYeW',
    txBase64: 'AZSt7hOeqcy6ghVgDl9i1idafI/6eWHcLI7oPRvcbKsjZMgW++4LapfGQeFr8drijz/QczXLBABdY22p34LzvAsBAAIDiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1wDBkZv5SEXMv/srbpyw5vnvIzlu8X3EmssQ5s6QAAAAAVKU1qZKSEGTSTocWDaOHx8NbXdvJK7geQfqEBBBUSNAwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dwDAQAFAsgsAQABAAkDIE4AAAAAAAACAQBvc3RpY2tpZXN0LzEgYm9hcmQgMjAyNi1XNTAgc2hhMjU2OjBjMTM3ZTQ3Y2E2OTc5NGY2MDBlZTQ4YWY3MTdjMmRkZWQyM2VlMjkyNjVkMmNhOWU4ODdjMGM0ZjNmMTUwNDUgcHJldjpnZW5lc2lz',
  },
};

test('key parsing in both forms; a signer never shows its secret', () => {
  for (const form of [G.secretBase58, G.secretJson]) {
    const s = makeSigner(form);
    assert.equal(s.address, G.publicKey);
    assert.equal(JSON.stringify(s), JSON.stringify({ address: G.publicKey }));
    assert.ok(!util.inspect(s).includes(G.secretBase58));
    assert.ok(!String(util.inspect(s)).includes('138,136'));
  }
  const seed = Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex');
  assert.equal(publicKeyFromSeed(seed).toString('hex'), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  for (const bad of ['xxNotAKey0OIl', '[1,2,3]', base58Encode(Buffer.alloc(64, 1))]) {
    let err = null;
    try { makeSigner(bad); } catch (e) { err = e; }
    assert.ok(err && !err.message.includes(bad));
  }
});

test('transaction bytes match the web3.js golden vector and the recorded board vector', () => {
  const s = makeSigner(G.secretBase58);
  const v = G.web3;
  assert.equal(buildSealTx(s, { blockhash: G.blockhash, unitLimit: v.units, unitPrice: v.microLamports, memo: v.memo }).base64, v.txBase64);
  const w = G.board;
  assert.equal(w.memo, sealMemo({ week: '2026-W50', sha256: '0c137e47ca69794f600ee48af717c2dded23ee29265d2ca9e887c0c4f3f15045', prev: null }));
  const tx = buildSealTx(s, { blockhash: G.blockhash, unitLimit: w.units, unitPrice: w.microLamports, memo: w.memo });
  assert.equal(tx.base64, w.txBase64);
  assert.equal(tx.sig, w.sig);
  const d = decodeTx(tx.base64);
  assert.deepEqual(d.header, [1, 0, 2]);
  assert.deepEqual(d.keys, [G.publicKey, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM], 'no account other than the payer and the two programs');
  assert.deepEqual(d.ixs.map(i => [i.program, i.accounts]), [[1, []], [1, []], [2, [0]]], 'compute limit, compute price, memo; nothing else');
  assert.equal(d.ixs[0].data[0], 2);
  assert.equal(d.ixs[1].data[0], 3);
  assert.equal(d.ixs[2].data.toString('utf8'), w.memo);
  assert.equal(d.trailing, 0);
  assert.equal(feeLamports(77000, 20000), 5000 + 1540);
  assert.throws(() => sealMessage({ payer: s.publicKey, blockhash: G.blockhash, unitLimit: 1000, unitPrice: 1, memo: 'x'.repeat(600) }), /too long/);
});

test('sealing a board: record written before and after sending, chained, unchanged on rerun', async () => {
  const dir = tmpDir();
  try {
    const chain = fakeChain();
    const logs = [];
    const board = fixtureBoard();
    const opts = { cluster: 'devnet', secret: G.secretBase58, rpc: chain.rpc, dir, sleep: async () => {}, log: m => logs.push(m) };
    const r1 = await sealBoard({ week: '2026-W50', board, ...opts });
    assert.equal(r1.status, 'confirmed');
    assert.equal(r1.sha256, boardHash(board));
    assert.equal(r1.prev, null);
    assert.equal(r1.memo, sealMemo({ week: '2026-W50', sha256: r1.sha256, prev: null }));
    assert.equal(r1.signer, G.publicKey);
    assert.ok(r1.slot > 0);
    const stored = readSeal('devnet', '2026-W50', dir);
    assert.equal(stored.signature, r1.signature);
    assert.equal(readSeal('mainnet-beta', '2026-W50', dir), null, 'a devnet seal is never stored as mainnet');
    // the next week chains to it
    const board2 = { ...fixtureBoard(), week: '2026-W51' };
    const r2 = await sealBoard({ week: '2026-W51', board: board2, ...opts });
    assert.equal(r2.prev, r1.signature);
    assert.equal(parseSealMemo(r2.memo).prev, r1.signature);
    assert.equal(latestConfirmed('devnet', dir).signature, r2.signature);
    // rerun with the same board sends nothing
    const before = chain.calls.length;
    const r3 = await sealBoard({ week: '2026-W51', board: board2, ...opts });
    assert.equal(r3.unchanged, true);
    assert.equal(chain.calls.length, before);
    // a forced rebuild of a sealed week is sealed again and points at the old seal
    board2.stats = { ...board2.stats, ranked: board2.stats.ranked + 1 };
    const r4 = await sealBoard({ week: '2026-W51', board: board2, ...opts });
    assert.equal(r4.prev, r2.signature);
    assert.equal(r4.history.at(-1).signature, r2.signature);
    // nothing written or logged contains the secret
    const all = fs.readdirSync(path.join(dir, 'devnet')).map(f => fs.readFileSync(path.join(dir, 'devnet', f), 'utf8')).join('') + logs.join('');
    assert.ok(!all.includes(G.secretBase58));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an unfunded wallet fails before anything is sent, with a plain message', async () => {
  const dir = tmpDir();
  try {
    const chain = fakeChain({ noSol: true });
    await assert.rejects(sealBoard({ week: '2026-W50', board: fixtureBoard(), cluster: 'devnet', secret: G.secretBase58, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} }), /no SOL for the fee/);
    assert.ok(!chain.calls.includes('sendTransaction'));
    assert.equal(readSeal('devnet', '2026-W50', dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sealFacts reads memo, signer and programs; the API checker compares the memo with the board', async () => {
  const memo = sealMemo({ week: '2026-W50', sha256: 'cd'.repeat(32), prev: null });
  const f = sealFacts(parsedTx({ signer: G.publicKey, memo }));
  assert.equal(f.memo, memo);
  assert.equal(f.signer, G.publicKey);
  assert.deepEqual(f.programs, [COMPUTE_BUDGET_PROGRAM, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM]);
  const dir = tmpDir();
  try {
    const chain = fakeChain();
    const board = fixtureBoard();
    await sealBoard({ week: '2026-W50', board, cluster: 'devnet', secret: G.secretBase58, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    const check = createSealChecker({ dir, rpcFor: () => chain.rpc });
    const ok = await check('2026-W50', boardHash(board));
    assert.equal(ok.status, 'pending_mainnet');
    assert.equal(ok.cluster, 'devnet');
    assert.equal(ok.memoMatches, true);
    // a board rebuilt after its seal: the old seal is shown as superseded, never as sealing this board
    const bad = await check('2026-W50', 'ef'.repeat(32));
    assert.equal(bad.status, 'superseded');
    assert.equal(bad.sealedSha256, boardHash(board));
    const none = await check('2026-W49', null);
    assert.equal(none.status, 'unsealed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the sealer refuses an RPC that serves another cluster than the one the record is filed under', async () => {
  const dir = tmpDir();
  try {
    // SEAL_RPC_URL left on a devnet RPC while sealing with --cluster mainnet-beta
    const chain = fakeChain({ network: 'devnet' });
    await assert.rejects(sealBoard({ week: '2026-W50', board: fixtureBoard(), cluster: 'mainnet-beta', secret: G.secretBase58, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} }), /serves devnet, not mainnet-beta/);
    assert.ok(!chain.calls.includes('sendTransaction'));
    assert.equal(readSeal('mainnet-beta', '2026-W50', dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the API checker never reports a seal as sealed when its RPC serves another cluster', async () => {
  const dir = tmpDir();
  try {
    const board = fixtureBoard();
    // a record filed under mainnet-beta whose transaction lives on devnet
    const devnet = fakeChain({ network: 'devnet' });
    const rec = await sealBoard({ week: '2026-W50', board, cluster: 'devnet', secret: G.secretBase58, rpc: devnet.rpc, dir, sleep: async () => {}, log: () => {} });
    fs.mkdirSync(path.join(dir, 'mainnet-beta'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'mainnet-beta', '2026-W50.json'), JSON.stringify({ ...rec, cluster: 'mainnet-beta' }));
    fs.rmSync(path.join(dir, 'devnet'), { recursive: true, force: true });
    const check = createSealChecker({ dir, rpcFor: () => devnet.rpc });
    const r = await check('2026-W50', boardHash(board));
    assert.equal(r.status, 'unverified');
    assert.equal(r.chain.ok, false);
    assert.match(r.chain.error, /serves devnet, not mainnet-beta/);
    // a second read inside the cache window gives the same answer
    assert.equal((await check('2026-W50', boardHash(board))).status, 'unverified');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a board rebuilt after its seal is not called sealed anywhere until it is sealed again', async () => {
  const dir = tmpDir();
  try {
    const board = fixtureBoard();
    const chain = fakeChain();
    await sealBoard({ week: '2026-W50', board, cluster: 'devnet', secret: G.secretBase58, rpc: chain.rpc, dir, sleep: async () => {}, log: () => {} });
    const sha = boardHash(board);
    assert.ok(isSealedBoard(sealForBoard('2026-W50', sha, dir), sha));
    assert.deepEqual(weekEntry(board, dir).sealed.cluster, 'devnet');
    // the forced correction: one number changes, so the hash changes
    const fixed = JSON.parse(JSON.stringify(board));
    fixed.tokens[fixed.boards.overall[0]].holders.now += 1;
    const sha2 = boardHash(fixed);
    const rec = sealForBoard('2026-W50', sha2, dir);
    assert.equal(rec.status, 'superseded');
    assert.equal(isSealedBoard(rec, sha2), false);
    assert.equal(weekEntry(fixed, dir).sealed, null);
    assert.match(sealBadge(rec, '2026-W50'), /Not sealed yet \(correction pending seal\)/);
    assert.match(buildThread(fixed, { seal: rec }).at(-1), /Not sealed yet/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
