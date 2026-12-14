// Vercel serverless entry for the read only JSON API of src/server.mjs (/api/* and /healthz).
// Vercel serves the static site from dist/ itself; only the API routes are rewritten to this function
// (see vercel.json). The function reads data/boards and data/seals (bundled with includeFiles) and
// never reads a key: .env is not uploaded (.vercelignore) and no secret is set on Vercel.
//
// vercel.json rewrites /api/<route> to /api/index?route=<route> and /healthz to /api/index?health=1.
// restorePath turns such a URL back into the path the visitor asked for, so the routes, the input
// checks and the error texts are exactly those of the local server.
import { createApp } from '../src/server.mjs';

export function restorePath(url) {
  const u = new URL(url || '/', 'http://localhost');
  if (u.pathname !== '/api/index' && u.pathname !== '/api/index.js') return url;
  const health = u.searchParams.get('health');
  const route = u.searchParams.get('route');
  u.searchParams.delete('health');
  u.searchParams.delete('route');
  const query = u.searchParams.toString();
  // a route that climbs out of /api ("../index.html", "%2e%2e/x", a backslash) is no API route: null,
  // and the handler answers 404, so this function never serves the static files (review of 2026-12-14)
  const r = route || '';
  if (health !== '1' && (/^[\/\\]/.test(r) || r.includes('\\') || r.split('/').some(seg => /^(\.|%2e){1,2}$/i.test(seg)))) return null;
  const pathname = health === '1' ? '/healthz' : '/api/' + r;
  return pathname + (query ? '?' + query : '');
}

// only the API and /healthz are this function's job
export function isFunctionPath(url) {
  if (typeof url !== 'string') return false;
  let p;
  try { p = new URL(url, 'http://localhost').pathname; } catch { return false; }
  return p === '/healthz' || p === '/api' || p.startsWith('/api/');
}

// On Vercel every request reaches the function through Vercel's proxy, which sets X-Forwarded-For to
// the visitor's address (and overwrites any value the visitor sent), so the rate limiter counts that.
export function createVercelHandler(opts = {}) {
  const app = createApp({ trustProxy: true, ...opts });
  return function handler(req, res) {
    const url = restorePath(req.url);
    if (!isFunctionPath(url)) {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'access-control-allow-origin': '*' });
      res.end(req.method === 'HEAD' ? '' : JSON.stringify({ error: 'Not found' }));
      return;
    }
    req.url = url;
    return app(req, res);
  };
}

export default createVercelHandler();
