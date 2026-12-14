// The Solana half of the Verify page as a pure function, so it can be tested without a browser.
// Only a memo read from Solana just now, in a transaction without error and signed by the project
// signer, can give a MATCH. The stored record (s.memo) is this server's own copy, and a static host
// has no chain read at all: both give a neutral "not confirmed here" line, never a MATCH.
import { parseSealMemo } from '../canonical.js';

// s: the /api/seal answer (or the record built into the page); computed: the hash this browser computed
// (null if it could not); apiOk: the answer came from the live API; apiFailed: the request to the live
// API itself failed just now (network error, 429 or 5xx), as opposed to a static host that has no API;
// address: the published signer. retry: true when a Try again is worth offering.
export function sealVerdict({ s, computed = null, apiOk = false, apiFailed = false, week, address = null, parse = parseSealMemo }) {
  const chain = s && s.chain;
  const fromChain = !!(apiOk && chain && !chain.error && typeof chain.memo === 'string');
  const signerOk = fromChain && !!chain.signer && chain.signer === s.signer && (!address || chain.signer === address);
  const confirmed = fromChain && chain.ok === true && !chain.err && signerOk;
  const parsed = confirmed ? parse(chain.memo) : null;
  const match = parsed && computed ? parsed.sha256 === computed && parsed.week === week : null;
  const memo = fromChain ? chain.memo : (s && s.memo) || null;
  let note, noteKind = 'warn';
  if (!apiOk && apiFailed) note = 'The live read from Solana failed just now, so the memo above is the stored record, not a reading from Solana. Read it again with the button, or open the explorer link or run the command line check to read it on Solana yourself.';
  else if (!apiOk) note = 'This copy of the site has no live chain read, so the memo above is the stored record, not a reading from Solana. Open the explorer link or run the command line check to read it on Solana yourself.';
  else if (chain && chain.error) note = `${chain.error} The memo above is the stored record, not a reading from Solana.`;
  else if (!fromChain) note = 'No chain reading came back, so the memo above is the stored record, not a reading from Solana.';
  else if (chain.err) note = 'The seal transaction FAILED on Solana, so it does not seal this board.';
  else if (!signerOk) note = `The seal transaction was signed by ${chain.signer || 'an unknown key'}, which is NOT the project signer${address ? ' published on this page' : ''}, so it does not count.`;
  else if (!confirmed) note = 'The transaction on Solana carries no readable seal memo, so it does not seal this board.';
  else { note = `Read from Solana just now: slot ${chain.slot != null ? Number(chain.slot).toLocaleString('en-US') : 'n/a'}, signed by the project signer, no error.`; noteKind = 'ok'; }
  let kind = '', text;
  if (match === true) { kind = 'ok'; text = 'MATCH: the hash in the memo read from Solana equals the hash your browser computed.'; }
  else if (match === false) { kind = 'bad'; text = 'MISMATCH: the memo on Solana names a different hash or week.'; }
  else if (confirmed && !computed) text = 'Your browser could not compute the hash, so there is nothing to compare with the memo. Use the command line check.';
  else text = 'Not confirmed from Solana here: check the explorer link or run the command line check below.';
  const retry = (!apiOk && apiFailed) || !!(apiOk && chain && chain.error) || (apiOk && !fromChain);
  return { fromChain, confirmed, signerOk, match, memo, note, noteKind, kind, text, retry };
}
