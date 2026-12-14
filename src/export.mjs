// Data products derived from the sealed board files (data/boards/<week>.json), for the server and the
// static site: summaries without per token series, per token files, the list of weeks, the thread.
//   dist/data/weeks.json                   [{ week, asOf, leader, sealed }] newest first
//   dist/data/<week>/board.json            the exact sealed board bytes
//   dist/data/<week>/index.json            the board without per token series (the public view)
//   dist/data/<week>/t/<mint>.json         one token row with its series (the public view)
// index.json, the token files and the API answers use the public view of the board (src/view.mjs):
// movement counted the way the pages count it, with moveBasis beside it, and only https images.
//   dist/thread/<week>.txt                 the weekly thread (never posted)
import fs from 'node:fs';
import path from 'node:path';
import { config, dirs } from './config.mjs';
import { isWeek, writeAtomic } from './util.mjs';
import { sealForBoard, isSealedBoard, boardHash, sha256 } from './seal.mjs';
import { buildThread, threadText } from './thread.mjs';
import { siteView } from './view.mjs';

export function listWeeks(dir = dirs.boards) {
  try { return fs.readdirSync(dir).filter(f => /^\d{4}-W\d{2}\.json$/.test(f)).map(f => f.slice(0, -5)).sort().reverse(); } catch { return []; }
}
export const boardFile = (week, dir = dirs.boards) => (isWeek(week) ? path.join(dir, week + '.json') : null);
export function readBoardBytes(week, dir = dirs.boards) {
  const f = boardFile(week, dir);
  if (!f) return null;
  try { return fs.readFileSync(f); } catch { return null; }
}
export function readBoard(week, dir = dirs.boards) {
  const b = readBoardBytes(week, dir);
  return b ? JSON.parse(b.toString('utf8')) : null;
}

// the board without per token series (the summary the home page needs)
export function summarize(board) {
  const tokens = {};
  for (const [mint, t] of Object.entries(board.tokens)) {
    const { series, ...rest } = t;
    tokens[mint] = rest;
  }
  return { ...board, tokens };
}

// the public view of a board, with the published board of the week before read from the same folder
export function publicView(board, dir = dirs.boards) {
  const pw = board.previous && board.previous.week;
  let prev = null;
  if (pw && isWeek(pw)) { try { prev = readBoard(pw, dir); } catch { prev = null; } }
  return siteView(board, prev);
}

// one token file or API answer: the row with the basis its rank.move uses
export function tokenDoc(view, week, mint) {
  const t = view.tokens[mint];
  return t ? { week, asOf: view.asOf, source: view.source, moveBasis: view.moveBasis, token: t } : null;
}

export function sealSummary(rec) {
  if (!rec) return null;
  return { cluster: rec.cluster, signature: rec.signature || null, status: rec.status, slot: rec.slot ?? null, sha256: rec.sha256 };
}

// sha: the hash of the board as it is now (computed when not given); a seal of another hash (an earlier
// build of the week) does not make this board sealed
export function weekEntry(board, sealsDir = dirs.seals, sha = boardHash(board)) {
  const leaderMint = board.boards.overall[0];
  const t = leaderMint ? board.tokens[leaderMint] : null;
  const rec = sealForBoard(board.week, sha, sealsDir);
  return {
    week: board.week, asOf: board.asOf,
    leader: t ? { mint: t.mint, symbol: t.symbol, name: t.name, score: t.score } : null,
    tracked: board.stats.tracked, ranked: board.stats.ranked,
    sealed: isSealedBoard(rec, sha) ? { cluster: rec.cluster, signature: rec.signature } : null,
  };
}

export function exportWeek(week, { boardsDir = dirs.boards, sealsDir = dirs.seals, distDir = dirs.dist, siteUrl = config.siteUrl || null } = {}) {
  const bytes = readBoardBytes(week, boardsDir);
  if (!bytes) throw new Error(`no board for ${week}`);
  const board = JSON.parse(bytes.toString('utf8'));
  const out = path.join(distDir, 'data', week);
  writeAtomic(path.join(out, 'board.json'), bytes);
  const view = publicView(board, boardsDir);
  writeAtomic(path.join(out, 'index.json'), JSON.stringify(summarize(view)));
  // per token files; old ones from an earlier build of the same week are removed first
  const tdir = path.join(out, 't');
  fs.rmSync(tdir, { recursive: true, force: true });
  fs.mkdirSync(tdir, { recursive: true });
  for (const mint of Object.keys(view.tokens)) fs.writeFileSync(path.join(tdir, mint + '.json'), JSON.stringify(tokenDoc(view, week, mint)));
  const seal = sealForBoard(week, sha256(bytes), sealsDir);
  const posts = buildThread(view, { siteUrl, seal });
  writeAtomic(path.join(distDir, 'thread', week + '.txt'), threadText(posts));
  writeWeeks({ boardsDir, sealsDir, distDir });
  return { tokens: Object.keys(board.tokens).length, posts };
}

export function writeWeeks({ boardsDir = dirs.boards, sealsDir = dirs.seals, distDir = dirs.dist } = {}) {
  const weeks = listWeeks(boardsDir).map(w => { const bytes = readBoardBytes(w, boardsDir); return weekEntry(JSON.parse(bytes.toString('utf8')), sealsDir, sha256(bytes)); });
  writeAtomic(path.join(distDir, 'data', 'weeks.json'), JSON.stringify(weeks));
  return weeks;
}
