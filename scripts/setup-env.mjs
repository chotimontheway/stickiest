// Writes .env for this project from the keys already kept in ../rug-detective/.env.
//   node scripts/setup-env.mjs [--from <path to another .env>]
// Copies COINGECKO_API_KEY and HELIUS_API_KEY only, keeps every other line of an existing .env and adds
// the project defaults that are missing, and limits the file to its owner. Prints only a count, never a key.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { restrictToOwner } from './owner-only.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let from = path.resolve(ROOT, '..', 'rug-detective', '.env');
let target = path.join(ROOT, '.env');
if (args[0] === '--from' && args[1]) from = path.resolve(args[1]);
else if (args.length) { console.error('Usage: node scripts/setup-env.mjs [--from <path to .env>]'); process.exit(2); }
// tests point the output somewhere else
if (process.env.STICKIEST_ENV_FILE) target = path.resolve(process.env.STICKIEST_ENV_FILE);

const lineRx = name => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=`);
const read = (text, name) => {
  const m = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=(.*)$`, 'm').exec(text);
  return m ? m[1].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '') : '';
};

let source;
try { source = fs.readFileSync(from, 'utf8'); } catch { console.error(`Could not read ${from}`); process.exit(1); }
const keys = { COINGECKO_API_KEY: read(source, 'COINGECKO_API_KEY'), HELIUS_API_KEY: read(source, 'HELIUS_API_KEY') };
const found = Object.values(keys).filter(Boolean).length;

const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
// Every existing line stays as it is (SITE_URL, SEAL_SECRET, caps, comments); only the two key lines
// are replaced, and the project defaults are added when missing.
const lines = old ? old.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n') : [];
for (const [name, value] of Object.entries(keys)) {
  const i = lines.findIndex(l => lineRx(name).test(l));
  if (i >= 0) lines[i] = `${name}=${value}`; else lines.push(`${name}=${value}`);
}
const defaults = { SEAL_SECRET: '', SEAL_CLUSTER: 'devnet', SEAL_RPC_URL: '', PORT: '8822', CG_PROJECT_CAP: '15000', SITE_URL: '' };
for (const [name, value] of Object.entries(defaults)) if (!lines.some(l => lineRx(name).test(l))) lines.push(`${name}=${value}`);
const tmp = `${target}.${process.pid}.tmp`;
fs.writeFileSync(tmp, lines.join('\n') + '\n', { mode: 0o600 });
fs.renameSync(tmp, target);
// the keys are secrets: owner only (on Windows the mode above does nothing, so the access list is set)
const note = restrictToOwner(target);
console.log(`wrote .env (${found} keys)`);
if (note) console.log(`Note: ${note}`);
