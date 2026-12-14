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
  const pathname = health === '1' ? '/healthz' : '/api/' + (route || '').replace(/^\/+/, '');
  return pathname + (query ? '?' + query : '');
}

// On Vercel every request reaches the function through Vercel's proxy, which sets X-Forwarded-For to
// the visitor's address (and overwrites any value the visitor sent), so the rate limiter counts that.
export function createVercelHandler(opts = {}) {
  const app = createApp({ trustProxy: true, ...opts });
  return function handler(req, res) {
    req.url = restorePath(req.url);
    return app(req, res);
  };
}

export default createVercelHandler();
