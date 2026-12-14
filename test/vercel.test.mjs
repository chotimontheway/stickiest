// The Vercel deployment: the API function entry (api/index.js), the rewrites that reach it, and the
// upload list (.vercelignore). No network: the function runs on a local http server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { restorePath, createVercelHandler } from '../api/index.js';
import { config } from '../src/config.mjs';
import { canonicalJson } from '../public/canonical.js';
import { fixtureBoard, tmpDir, META, ROOT } from './helpers.mjs';

const checker = async week => ({ week, status: 'unsealed', cluster: null, signature: null });
const keys = () => [config.cgKey, config.heliusKey, config.sealSecret].filter(k => k && k.length >= 8);

function folders() {
  const dir = tmpDir();
  const boardsDir = path.join(dir, 'boards'), sealsDir = path.join(dir, 'seals'), distDir = path.join(dir, 'dist');
  for (const d of [boardsDir, sealsDir, distDir]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(boardsDir, '2026-W50.json'), canonicalJson(fixtureBoard()));
  return { dir, boardsDir, sealsDir, distDir };
}
async function withHandler(opts, fn) {
  const server = http.createServer(createVercelHandler(opts));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { return await fn(base); } finally { await new Promise(r => server.close(r)); }
}
const get = async (url, init) => { const r = await fetch(url, init); return { status: r.status, headers: r.headers, text: await r.text() }; };

test('restorePath turns the rewritten function URL back into the path the visitor asked for', () => {
  assert.equal(restorePath('/api/index?route=boards/latest'), '/api/boards/latest');
  assert.equal(restorePath('/api/index?route=boards%2F2026-W50%2Fraw'), '/api/boards/2026-W50/raw');
  assert.equal(restorePath('/api/index?health=1'), '/healthz');
  assert.equal(restorePath('/api/index?route='), '/api/');
  assert.equal(restorePath('/api/index'), '/api/');
  assert.equal(restorePath('/api/index?route=boards&x=1'), '/api/boards?x=1');
  // a URL Vercel already passed through unchanged stays as it is
  assert.equal(restorePath('/api/seal/2026-W50'), '/api/seal/2026-W50');
  assert.equal(restorePath('/healthz'), '/healthz');
});

test('the Vercel function answers the API routes exactly like the local server and never echoes a key', async () => {
  const f = folders();
  try {
    await withHandler({ ...f, checker, perMinute: 1000 }, async base => {
      const bodies = [];
      const h = await get(`${base}/api/index?health=1`); bodies.push(h.text);
      assert.equal(h.status, 200);
      assert.deepEqual(JSON.parse(h.text), { ok: true, latestWeek: '2026-W50' });
      const latest = await get(`${base}/api/index?route=boards/latest`); bodies.push(latest.text);
      assert.equal(latest.status, 200);
      assert.equal(JSON.parse(latest.text).week, '2026-W50');
      const raw = await get(`${base}/api/index?route=boards/2026-W50/raw`);
      assert.equal(raw.status, 200);
      assert.equal(raw.text, fs.readFileSync(path.join(f.boardsDir, '2026-W50.json'), 'utf8'));
      const tok = await get(`${base}/api/index?route=tokens/2026-W50/${META.trump.mint}`); bodies.push(tok.text);
      assert.equal(tok.status, 200);
      assert.equal(JSON.parse(tok.text).token.mint, META.trump.mint);
      const seal = await get(`${base}/api/index?route=seal/2026-W50`); bodies.push(seal.text);
      assert.equal(JSON.parse(seal.text).status, 'unsealed');
      for (const [route, status] of [['tokens/2026-W50/not-a-mint', 400], ['boards/2026-W49', 404], ['nothing', 404], ['', 404]]) {
        const r = await get(`${base}/api/index?route=${route}`); bodies.push(r.text);
        assert.equal(r.status, status, route);
        assert.equal(typeof JSON.parse(r.text).error, 'string');
      }
      for (const b of bodies) for (const k of keys()) assert.ok(!b.includes(k), 'a key leaked into a response');
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('on Vercel the rate limit counts the visitor address Vercel puts in X-Forwarded-For', async () => {
  const f = folders();
  try {
    await withHandler({ ...f, checker, perMinute: 8 }, async base => {
      const codes = [];
      for (let i = 0; i < 14; i++) codes.push((await get(`${base}/api/index?route=boards`, { headers: { 'x-forwarded-for': '203.0.113.7' } })).status);
      assert.ok(codes.includes(429), codes.join(','));
      // another visitor behind the same proxy has a bucket of its own
      assert.equal((await get(`${base}/api/index?route=boards`, { headers: { 'x-forwarded-for': '198.51.100.9' } })).status, 200);
    });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('vercel.json serves the prebuilt dist and sends only the API routes to the function', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(v.outputDirectory, 'dist');
  assert.equal(v.framework, null);
  assert.doesNotMatch(v.buildCommand, /npm|node/, 'Vercel must not rebuild the site');
  const fn = v.functions['api/index.js'];
  assert.match(fn.includeFiles, /data\/\{boards,seals\}/);
  for (const r of v.rewrites) {
    assert.ok(r.source === '/healthz' || r.source === '/healthz/' || r.source === '/api' || r.source.startsWith('/api/'), r.source);
    assert.ok(r.destination.startsWith('/api/index?'), r.destination);
    assert.equal(restorePath(r.destination.replace(':route*', 'boards/latest')), r.source.startsWith('/healthz') ? '/healthz' : r.source === '/api' ? '/api/' : '/api/boards/latest');
  }
  const embed = v.headers.find(h => h.source === '/embed/(.*)').headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(embed, /frame-ancestors \*/);
  const all = v.headers.find(h => h.source === '/(.*)').headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(all, /frame-ancestors 'self'/);
  const text = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  for (const k of keys()) assert.ok(!text.includes(k));
});

// the relative imports the function loads, followed through every file
function importGraph(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) importGraph(path.resolve(path.dirname(file), m[1]), seen);
  return seen;
}

test('.vercelignore uploads only the site, the function and what it reads, never .env or keypairs', () => {
  const lines = fs.readFileSync(path.join(ROOT, '.vercelignore'), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
  assert.equal(lines[0], '/*', 'everything is ignored unless allowed');
  const allowed = lines.filter(l => l.startsWith('!')).map(l => l.slice(2));
  for (const need of ['api', 'src', 'public', 'dist', 'data/boards', 'data/seals', 'package.json', 'vercel.json']) assert.ok(allowed.includes(need), need);
  for (const secret of ['.env', '.env*', '*keypair*.json', 'id.json', '*.key']) assert.ok(lines.includes(secret), secret);
  assert.ok(!allowed.some(a => a.startsWith('.env') || a.startsWith('data/cache') || a.startsWith('data/runs')), 'no secret or cache folder is allowed');
  // data is opened only to reach data/boards and data/seals: everything else in it is ignored again
  assert.ok(lines.indexOf('/data/*') > lines.indexOf('!/data'), 'data/* is ignored again after !/data');
  // every file the function imports is inside an allowed folder
  for (const f of importGraph(path.join(ROOT, 'api', 'index.js'))) {
    const rel = path.relative(ROOT, f).split(path.sep).join('/');
    assert.ok(allowed.includes(rel.split('/')[0]), `${rel} would not be uploaded`);
  }
});
