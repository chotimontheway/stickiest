// Loads .env (if present) and exposes typed settings. Keys stay on the server side only.
// Pattern copied from Rug Detective src/config.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && !process.env.STICKIEST_NO_ENV) process.loadEnvFile(envFile);

const num = (v, d) => (v === undefined || v === '' || isNaN(+v) ? d : +v);
const env = process.env;

export const config = {
  cgKey: env.COINGECKO_API_KEY || '',
  // the key allows 500 calls a minute; we stay well below it because Rug Detective shares the key
  cgRpm: num(env.CG_RPM, 240),
  cgMonthlyCap: num(env.CG_MONTHLY_CAP, 450000),
  // hard stop for this project's own CoinGecko calls during development (shared key)
  cgProjectCap: num(env.CG_PROJECT_CAP, 15000),
  heliusKey: env.HELIUS_API_KEY || '',
  port: num(env.PORT, 8822),
  // our own API: requests per minute per IP
  apiPerMinute: num(env.API_PER_MINUTE, 120),
  // set to 1 only when the server runs behind your own reverse proxy or tunnel: the rate limiter then
  // counts the last X-Forwarded-For hop instead of the proxy's address
  trustProxy: /^(1|true|yes)$/i.test(env.TRUST_PROXY || ''),
  sealSecret: env.SEAL_SECRET || '',
  sealRpcUrl: env.SEAL_RPC_URL || '',
  sealCluster: env.SEAL_CLUSTER || 'devnet',
  // the public origin of the site (for canonical links, share images and the thread); empty = unset
  siteUrl: (env.SITE_URL || '').trim().replace(/\/+$/, ''),
};

const dataDir = env.STICKIEST_DATA_DIR ? path.resolve(env.STICKIEST_DATA_DIR) : path.join(ROOT, 'data');
const distDir = env.STICKIEST_DIST_DIR ? path.resolve(env.STICKIEST_DIST_DIR) : path.join(ROOT, 'dist');

export const dirs = {
  data: dataDir,
  boards: path.join(dataDir, 'boards'),
  seals: path.join(dataDir, 'seals'),
  runs: path.join(dataDir, 'runs'),
  // the universe of each week as it was first built (so a rebuild of a past week tracks the same tokens)
  universe: path.join(dataDir, 'universe'),
  cache: path.join(dataDir, 'cache'),
  cg: path.join(dataDir, 'cache', 'cg'),
  dist: distDir,
};
export function ensureDirs() {
  for (const k of ['data', 'boards', 'seals', 'runs', 'universe', 'cache', 'cg']) fs.mkdirSync(dirs[k], { recursive: true });
}
