// Seals a weekly board on Solana (SPL Memo from the project wallet), chained to the previous seal.
//   node scripts/seal.mjs [<week>] [--cluster devnet|mainnet-beta] [--dry-run] [--yes]
// Without a week it seals the OLDEST board that has no confirmed seal on the cluster, so with two
// unsealed weeks the chain still runs forward in time; each seal points at the newest confirmed seal
// of an earlier week. Before anything is sent it prints the week, cluster, signer, the exact memo and
// the most the fee can be, then asks for a y/N answer when run in a terminal. Outside a terminal
// nothing is sent without --yes, on any cluster. The secret key is never printed.
import readline from 'node:readline/promises';
import { config, ensureDirs } from '../src/config.mjs';
import { isWeek, safeMessage, flushUsage } from '../src/util.mjs';
import { listWeeks, readBoard, exportWeek } from '../src/export.mjs';
import { buildSite } from '../src/build.mjs';
import { PROJECT_SIGNER } from '../public/project.js';
import { sealBoard, boardHash, readSeal, latestConfirmed, laterConfirmed, makeSigner, CLUSTERS, sealMemo, maxSealFee, plannedPrev } from '../src/seal.mjs';

const usage = 'Usage: node scripts/seal.mjs [<week>] [--cluster devnet|mainnet-beta] [--dry-run] [--yes]';
const args = process.argv.slice(2);
let week = null, cluster = config.sealCluster, dry = false, yes = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--cluster') cluster = args[++i];
  else if (a === '--dry-run') dry = true;
  else if (a === '--yes') yes = true;
  else if (isWeek(a) && !week) week = a;
  else { console.error(usage); process.exit(2); }
}
if (!CLUSTERS.includes(cluster)) { console.error(`Unknown cluster ${cluster}\n${usage}`); process.exit(2); }
ensureDirs();
const weeks = listWeeks();
if (!weeks.length) { console.error('No board built yet. Run npm run report first.'); process.exit(1); }
// listWeeks is newest first: walk it oldest first
if (!week) week = weeks.slice().reverse().find(w => { const s = readSeal(cluster, w); return !(s && s.status === 'confirmed' && s.sha256 === boardHash(readBoard(w))); }) || weeks[0];
const board = readBoard(week);
if (!board) { console.error(`No board for ${week}`); process.exit(1); }

const hash = boardHash(board);
const existing = readSeal(cluster, week);
const already = existing && existing.status === 'confirmed' && existing.sha256 === hash;
let address = null;
try { address = config.sealSecret ? makeSigner(config.sealSecret).address : null; } catch (e) { console.error(`SEAL_SECRET is not usable: ${safeMessage(e)}`); process.exit(1); }
const fee = maxSealFee();
console.log(`Week      ${week}`);
console.log(`Cluster   ${cluster}`);
console.log(`sha256    ${hash}`);
console.log(`Signer    ${address || '(none: run npm run keygen)'}`);
if (address && address !== PROJECT_SIGNER) console.log(`Warning   this key is not the published project wallet ${PROJECT_SIGNER}; npm run verify will not accept its seals unless it is given --wallet ${address}`);
console.log(`Memo      ${already ? existing.memo : sealMemo({ week, sha256: hash, prev: plannedPrev(existing, latestConfirmed(cluster, undefined, { before: week })) })}`);
const later = already ? [] : laterConfirmed(cluster, week);
if (later.length && !(existing && existing.status === 'confirmed')) console.log(`Warning   ${later.map(s => s.week).join(', ')} ${later.length === 1 ? 'is' : 'are'} already sealed on ${cluster}; this seal starts from the newest earlier week, so the later seal${later.length === 1 ? ' does' : 's do'} not point at it`);
console.log(`Max fee   ${fee.toLocaleString('en-US')} lamports (${(fee / 1e9).toFixed(6)} SOL); no transfer, the transaction holds only a compute budget and a memo`);

// every send is approved: a y/N question in a terminal, or --yes for a scripted run, on every cluster
async function approved() {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    console.error(`Not run in a terminal, so there is no one to answer the y/N question. Check the memo and fee above, then run again with --yes to send this seal on ${cluster}.`);
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`Send this seal on ${cluster}? [y/N] `)).trim()); } finally { rl.close(); }
}

if (already) {
  console.log('Already sealed with this hash. Nothing was sent.');
} else if (dry || !address) {
  console.log('Dry run: nothing was sent.');
  process.exitCode = address ? 0 : 1;
} else if (!(await approved())) {
  console.log('Not sent.');
  process.exitCode = 1;
} else {
  try {
    const rec = await sealBoard({ week, board, cluster });
    console.log(`Memo      ${rec.memo}`);
    console.log(`Status    ${rec.status}${rec.unchanged ? ' (already sealed with this hash)' : ''}`);
    if (rec.signature) console.log(`Signature ${rec.signature}`);
    if (rec.slot) console.log(`Slot      ${rec.slot}`);
    if (rec.fee != null) console.log(`Fee       ${rec.fee} lamports`);
    if (rec.error && rec.status !== 'confirmed') console.log(`Note      ${rec.error}`);
    if (rec.status === 'confirmed') console.log(`Explorer  https://explorer.solana.com/tx/${rec.signature}${cluster === 'mainnet-beta' ? '' : `?cluster=${cluster}`}`);
    exportWeek(week);
    // the badges, the Verify page and the share cards all show the seal state: rebuild them now
    if (rec.status === 'confirmed') {
      try { await buildSite({ log: m => console.log(m) }); console.log('Site      rebuilt with the new seal (pages and share cards)'); }
      catch (e) { console.error(`The seal is confirmed, but the site rebuild failed: ${safeMessage(e)}. Run npm run build.`); }
    }
    process.exitCode = rec.status === 'confirmed' ? 0 : 1;
  } catch (e) {
    console.error(`Seal failed: ${safeMessage(e)}`);
    process.exitCode = 1;
  }
}
flushUsage();
