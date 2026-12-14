// The weekly text thread (spec 13): 6 posts of at most 280 characters, numbers from the board only.
// Generated into dist/thread/<week>.txt, never posted.
import { pct, pct1, signedPct, score1 } from './text.mjs';
import { longDate } from './time.mjs';
import { symbolLabels, TAGLINE } from '../public/js/format.js';

export const MAX_POST = 280;

// room for the "1/6" line that threadText puts in front
const BODY = MAX_POST - 5;
function fit(text) {
  if (text.length <= BODY) return text;
  // drop whole trailing lines until it fits (never cut a number or an address in half)
  const lines = text.split('\n');
  while (lines.length > 1 && lines.join('\n').length > BODY) lines.pop();
  return lines.join('\n').slice(0, BODY);
}

// siteUrl: the public site origin (SITE_URL); without it the last post names no link at all.
export function buildThread(board, { siteUrl = null, seal = null } = {}) {
  const T = board.tokens;
  const top = board.boards.overall.map(m => T[m]).filter(Boolean);
  const weekNo = Number(board.week.slice(6));
  const year = board.week.slice(0, 4);
  const posts = [];

  // a symbol that two tracked tokens share is followed by the name, so no line is ambiguous
  const label = symbolLabels(Object.values(T));
  const sym = t => label.get(t.mint) || t.symbol;
  posts.push(`Stickiest Communities, week ${weekNo} ${year}. ${TAGLINE}\n\n${board.headline.text}`);

  // the header counts the rows that fit, so it never promises a row that was cut
  const lines = top.slice(0, 5).map(t => `${t.rank.tied ? '=' : ''}${t.rank.overall}. ${sym(t)} ${score1(t.score)}: kept ${pct1(t.holders.retention)}%, price -${pct1(t.price.drawdown)}%`);
  const topPost = n => `Top ${n} by score (holders kept x price fall):\n${lines.slice(0, n).join('\n')}`;
  let n = lines.length;
  while (n > 1 && topPost(n).length > BODY) n--;
  if (lines.length) posts.push(topPost(n));
  else posts.push('No token is ranked this week.');

  const growth = board.boards.growth.map(m => T[m]).filter(Boolean);
  const trump = Object.values(T).find(t => t.coinId === 'official-trump');
  const melania = Object.values(T).find(t => t.coinId === 'melania-meme');
  if (trump && melania) {
    posts.push(`Same weekend, different fans: TRUMP kept ${pct1(trump.holders.retention)}% of its holders, MELANIA ${pct1(melania.holders.retention)}%. Prices are ${pct1(trump.price.drawdown)}% and ${pct1(melania.price.drawdown)}% below their highs.`);
  } else if (growth[0]) {
    const g = growth[0];
    posts.push(`Growing while falling: ${sym(g)} holders ${signedPct(g.holders.h4w)} in 4 weeks while its price moved ${signedPct(g.price.p4w)}.`);
  } else {
    posts.push(`On the ranked table the median share kept is ${pct1(board.stats.medianRetention)}% and the median price fall is ${pct1(board.stats.medianDrawdown)}%.`);
  }

  const scatter = board.boards.scatter.map(m => T[m]).filter(Boolean).slice(0, 3);
  if (scatter.length) {
    const s = scatter.map(t => {
      const drop = (t.flags || []).find(f => f.code === 'sudden_drop' && f.recent);
      return `${sym(t)} ${signedPct(t.holders.h4w)}${drop ? ` (sudden drop ${longDate(drop.at)}, often dust accounts closing)` : ''}`;
    });
    posts.push(`Losing holders fastest, over 4 weeks:\n${s.join('\n')}`);
  } else {
    posts.push('Losing holders fastest: no ranked token lost holders over the last 4 weeks.');
  }

  posts.push('Method: score = 100 x share of holders kept since the holder peak x share of price lost since the high. Net holder counts, weekly points, daily closes. Only tokens whose price at least halved are ranked.');

  const sealLine = seal && seal.status === 'confirmed'
    ? `Sealed on Solana ${seal.cluster === 'mainnet-beta' ? 'mainnet' : seal.cluster}, tx ${seal.signature}`
    : 'Not sealed yet.';
  posts.push(`${siteUrl ? `Full table: ${siteUrl}\n` : ''}${sealLine}\nData from CoinGecko: https://www.coingecko.com`);

  return posts.map(fit);
}

export const threadText = posts => posts.map((p, i) => `${i + 1}/${posts.length}\n${p}`).join('\n\n') + '\n';
