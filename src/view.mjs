// The public view of a sealed board: what the pages, the exported data files and the API show.
// Pure functions, no I/O. The sealed file itself (data/boards/<week>.json, /data/<week>/board.json and
// /api/boards/<week>/raw) is never changed; only copies made from it are.
//
// Two corrections are made on the copy:
// 1. Movement. A board built before movement used the published previous board stores positions
//    rebuilt from its own series (previous.reconstructed). When the published board of that week is
//    at hand, rank.move is counted from it instead, so a token that was not ranked on it is NEW and
//    the pages, the data files and the API agree. moveBasis says which basis rank.move uses.
// 2. Images. Only an absolute https URL is a token image. CoinGecko answers "missing_large.png" (a
//    relative placeholder) for a coin without a logo; that and anything else become null, so the
//    monogram shows instead of a request for a file that does not exist.
import { publishedPositions } from './boards.mjs';
import { cleanImage } from './util.mjs';

export { cleanImage };

// The basis of rank.move on the copy: { week, published, rebuilt }.
//   published: true   rank.move counts from the published board of `week`
//   rebuilt: true     rank.move is the stored value, counted from a board rebuilt from the series
export function moveBasisOf(board, prev) {
  const pw = (board.previous && board.previous.week) || null;
  if (!board.previous) return { week: null, published: false, rebuilt: false };
  if (board.previous.reconstructed === false) return { week: pw, published: true, rebuilt: false };
  if (prev && pw && (!prev.week || prev.week === pw)) return { week: pw, published: true, rebuilt: false };
  return { week: pw, published: false, rebuilt: true };
}

const cleanRow = t => (t && 'image' in t ? { ...t, image: cleanImage(t.image) } : t);

// A copy of the board with both corrections. prev: the published board of board.previous.week, or null.
// The tokens are new objects; the series arrays are shared with the sealed board (read only).
export function siteView(board, prev = null) {
  const basis = moveBasisOf(board, prev);
  const applyPub = basis.published && board.previous && board.previous.reconstructed !== false;
  const pos = applyPub ? publishedPositions(prev) : null;
  const tokens = {};
  for (const [mint, t] of Object.entries(board.tokens || {})) {
    const row = cleanRow(t);
    if (pos && row.rank && row.rank.overall != null) row.rank = { ...row.rank, move: pos[mint] == null ? 'new' : pos[mint] - row.rank.overall };
    tokens[mint] = row;
  }
  return { ...board, tokens, notRanked: (board.notRanked || []).map(cleanRow), moveBasis: basis };
}
