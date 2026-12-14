import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/server.mjs';
import { config } from '../src/config.mjs';
import { canonicalJson } from '../public/canonical.js';
import { fixtureBoard, tmpDir, META } from './helpers.mjs';

async function withServer(opts, fn) {
  const server = http.createServer(createApp(opts));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { return await fn(base); } finally { await new Promise(r => server.close(r)); }
}
const get = async (url, init) => { const r = await fetch(url, init); const buf = Buffer.from(await r.arrayBuffer()); return { status: r.status, headers: r.headers, buf, text: buf.toString('utf8') }; };
const keys = () => [config.cgKey, config.heliusKey, config.sealSecret].filter(k => k && k.length >= 8);

function folders({ withSite = false } = {}) {
  const dir = tmpDir();
  const boardsDir = path.join(dir, 'boards'), sealsDir = path.join(dir, 'seals'), distDir = path.join(dir, 'dist');
  fs.mkdirSync(boardsDir); fs.mkdirSync(sealsDir); fs.mkdirSync(distDir);
  const board = fixtureBoard();
  fs.writeFileSync(path.join(boardsDir, '2026-W50.json'), canonicalJson(board));
  if (withSite) fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>t</title><p>Data from CoinGecko</p>');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'outside dist');
  return { dir, board, boardsDir, sealsDir, distDir };
}
const checker = async week => ({ week, status: 'unsealed', cluster: null, signature: null });

test('API routes answer 200, 400, 404 and 405 correctly and never echo a key', async () => {
  const f = folders();
  try {
    await withServer({ ...f, checker, perMinute: 1000 }, async base => {
      const bodies = [];
      const h = await get(`${base}/healthz`); bodies.push(h.text);
      assert.equal(h.status, 200);
      assert.deepEqual(JSON.parse(h.text), { ok: true, latestWeek: '2026-W50' });

      const list = await get(`${base}/api/boards`); bodies.push(list.text);
      assert.equal(list.status, 200);
      const weeks = JSON.parse(list.text);
      assert.equal(weeks[0].week, '2026-W50');
      assert.equal(weeks[0].leader.mint, f.board.boards.overall[0]);
      assert.equal(weeks[0].sealed, null);

      const latest = await get(`${base}/api/boards/latest`); bodies.push(latest.text);
      assert.equal(latest.status, 200);
      const sum = JSON.parse(latest.text);
      assert.equal(sum.week, '2026-W50');
      assert.equal(sum.tokens[META.trump.mint].series, undefined, 'the summary has no per token series');
      assert.equal(sum.source.name, 'CoinGecko');

      const raw = await get(`${base}/api/boards/2026-W50/raw`);
      assert.equal(raw.status, 200);
      assert.ok(raw.buf.equals(fs.readFileSync(path.join(f.boardsDir, '2026-W50.json'))), 'the raw route returns the exact file bytes');
      const again = await get(`${base}/api/boards/2026-W50/raw`, { headers: { 'if-none-match': raw.headers.get('etag') } });
      assert.equal(again.status, 304);

      const tok = await get(`${base}/api/tokens/2026-W50/${META.trump.mint}`); bodies.push(tok.text);
      assert.equal(tok.status, 200);
      assert.equal(JSON.parse(tok.text).token.series.h.length, 100);

      const seal = await get(`${base}/api/seal/2026-W50`);
      assert.equal(JSON.parse(seal.text).status, 'unsealed');

      for (const [url, status] of [
        ['/api/boards/2026-50', 400], ['/api/boards/2026-W49', 404], ['/api/boards/latest/raw', 404],
        ['/api/tokens/2026-W50/not-a-mint', 400], ['/api/tokens/2026-W50/So11111111111111111111111111111111111111112', 404],
        ['/api/tokens/W50/' + META.trump.mint, 400], ['/api/seal/x', 400], ['/api/nothing', 404],
      ]) {
        const r = await get(base + url); bodies.push(r.text);
        assert.equal(r.status, status, url);
        assert.ok(typeof JSON.parse(r.text).error === 'string', url);
      }
      const post = await get(`${base}/api/boards`, { method: 'POST', body: '{}' });
      assert.equal(post.status, 405);
      for (const b of bodies) for (const k of keys()) assert.ok(!b.includes(k), 'a key leaked into a response');
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('our own API is rate limited per IP', async () => {
  const f = folders();
  try {
    await withServer({ ...f, checker, perMinute: 8 }, async base => {
      const codes = [];
      for (let i = 0; i < 14; i++) codes.push((await get(`${base}/api/boards`)).status);
      assert.ok(codes.includes(429), codes.join(','));
      assert.equal(codes[0], 200);
      // static files and the health check are not counted
      assert.equal((await get(`${base}/healthz`)).status, 200);
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('static files: index with CSP, no path traversal, placeholder before the site is built', async () => {
  const f = folders();
  try {
    await withServer({ ...f, checker }, async base => {
      const ph = await get(`${base}/`);
      assert.equal(ph.status, 200);
      assert.match(ph.text, /Data from CoinGecko/);
      assert.match(ph.text, /2026-W50/);
      fs.writeFileSync(path.join(f.distDir, 'index.html'), '<!doctype html><title>t</title><p>Data from CoinGecko</p>');
      const home = await get(`${base}/`);
      assert.equal(home.status, 200);
      assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
      assert.equal(home.headers.get('cache-control'), 'public, max-age=300');
      for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt']) {
        const r = await get(base + p);
        assert.ok([403, 404].includes(r.status), `${p} gave ${r.status}`);
        assert.ok(!r.text.includes('outside dist'));
      }
      assert.equal((await get(`${base}/missing.css`)).status, 404);
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
