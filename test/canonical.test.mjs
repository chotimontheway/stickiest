import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { canonicalJson, sealedText, sha256Hex, sealMemo, parseSealMemo } from '../public/canonical.js';
import { boardHash } from '../src/seal.mjs';
import { fixtureBoard } from './helpers.mjs';

test('canonical JSON: key order does not matter, no whitespace, nested objects sorted', () => {
  const a = { b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } };
  const b = { a: { c: 'x', d: [3, { y: 2, z: 1 }] }, b: 1 };
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(canonicalJson(a), '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
  assert.equal(canonicalJson({ u: undefined, n: null }), '{"n":null}');
});

test('the board hash is stable across runs and changes when one number changes', async () => {
  const b1 = fixtureBoard(), b2 = fixtureBoard();
  assert.equal(boardHash(b1), boardHash(b2));
  const reverseKeys = v => (Array.isArray(v) ? v.map(reverseKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map(k => [k, reverseKeys(v[k])])) : v);
  const shuffled = reverseKeys(b1);
  assert.notEqual(JSON.stringify(shuffled), JSON.stringify(b1));
  assert.equal(boardHash(shuffled), boardHash(b1));
  // Web Crypto in the browser gives the same hash as node:crypto
  assert.equal(await sha256Hex(sealedText(b1)), crypto.createHash('sha256').update(sealedText(b1)).digest('hex'));
  const mint = b1.boards.overall[0];
  b2.tokens[mint].holders.now += 1;
  assert.notEqual(boardHash(b2), boardHash(b1));
});

test('memo build and parse round trip; the memo is far below the 566 byte limit', () => {
  const sha = 'ab'.repeat(32);
  const sig = '3yQkaejbPoW4ydAi8rVzhgeSucaZkN8pa1qbcUxj4VWGYt2D7GmTCnwtCViKtDSLBGMss5UMZV6AkA6cZP9xhYeW';
  const first = sealMemo({ week: '2026-W50', sha256: sha, prev: null });
  assert.equal(first, `stickiest/1 board 2026-W50 sha256:${sha} prev:genesis`);
  assert.deepEqual(parseSealMemo(first), { version: 1, week: '2026-W50', sha256: sha, prev: null });
  const next = sealMemo({ week: '2026-W51', sha256: sha, prev: sig });
  assert.deepEqual(parseSealMemo(next), { version: 1, week: '2026-W51', sha256: sha, prev: sig });
  assert.ok(Buffer.byteLength(next) < 566);
  assert.equal(parseSealMemo('rugdetective/1 x'), null);
  assert.equal(parseSealMemo(first.replace('sha256:', 'sha1:')), null);
});
