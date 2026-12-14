// Universe (spec section 3): which Solana tokens a board tracks, deterministic given the API answers.
//   1. coins/list: coin id -> Solana mint (first platform key must be solana)
//   2. coins/markets for two Solana categories, page by page until market cap drops below the floor
//   3. candidates: Solana mint, native first platform, market cap and 24 h volume floors
//   4. coins/{id}: keep asset_platform_id solana, drop stablecoins, staked, wrapped, bridged, tokenized
//   5. cap by market cap
import { isAddress, cleanImage } from './util.mjs';

export const RULES = Object.freeze({
  categories: ['solana-meme-coins', 'solana-ecosystem'],
  minMarketCap: 250000,
  minVolume24h: 5000,
  cap: 600,
  maxPages: 12,
});

export const EXCLUDE_RX = /stablecoin|liquid stak|liquid restak|wrapped|bridged|tokenized|xstocks|commodity-backed|gold|fiat-backed|yield-bearing|leveraged|\blp tokens?\b/i;
// Measured on 2026-12-07: CoinGecko also puts protocol tokens in these categories. A category naming
// a protocol's own token ("Liquid Staking Governance Tokens", "Stablecoin Issuer") never excludes, and
// a coin that CoinGecko also lists under Governance is not excluded by its protocol's sector either
// (liquid staking or tokenized assets: JTO, MNDE, CLOUD and PRCL stay in; staked SOL tokens and yield
// tokens without such a category stay out). Stablecoin, wrapped, bridged, leveraged and LP categories
// still exclude a governance coin.
export const EXCLUDE_EXCEPT_RX = /governance token|issuer/i;
export const GOVERNANCE_RX = /\bgovernance\b/i;
const SECTOR_RX = /liquid stak|liquid restak|tokenized/i;
// Also measured on 2026-12-07: some wrappers carry only loose categories. A name that says strategy
// token or USDC/USDT marks a wrapper, and a short reviewed list covers the rest, each with its reason.
export const NAME_EXCLUDE_RX = /\bstrategy token\b|\busd[ct]\b/i;
export const REVIEWED_EXCLUDE = Object.freeze({
  'gold-11': 'Tokenized gold (ORO), reviewed by hand: CoinGecko lists it only under Real World Assets',
});
// Coins left out by hand because their name is offensive (hate symbols, slurs): the site would
// otherwise give them a token page and a share card. Reviewed on 2026-12-08; each entry names the reason.
export const OFFENSIVE_EXCLUDE = Object.freeze({
  swasticoin: 'Left out by hand: the coin name refers to the swastika, a hate symbol',
});

export const RULE_TEXT = 'Coins in the CoinGecko categories solana-meme-coins and solana-ecosystem whose home chain is Solana, '
  + 'with a market cap of at least $250,000 and 24 h volume of at least $5,000; stablecoins, liquid staking tokens, '
  + 'wrapped, bridged, tokenized, commodity backed, leveraged and LP tokens are left out using each coin\'s CoinGecko categories '
  + '(governance tokens of liquid staking, tokenized asset and stablecoin protocols stay in), as are strategy and USDC wrappers '
  + 'by name, a short reviewed list of wrappers that CoinGecko categorizes loosely, and a short reviewed list of coins with offensive names.';

// Division per token, first match wins (spec section 3), on whole words of the category names.
// Categories that name where a coin was launched or listed, an index, a fund portfolio, an ecosystem
// or an airdrop say nothing about the coin's own sector and are skipped (review of 2026-12-14: "Coinbase
// 50 Index" matched /dex/ and made Helium DeFi, "Binance Launchpad" made STEPN's GMT DeFi, "CoinList
// Launchpad" made PIPE and 2Z DeFi, "Binance Wallet IDO" made Bubblemaps Infrastructure). The bare
// category "Launchpad" (a launchpad protocol's own token) counts as DeFi only when no other division
// matches, so Metaplex (NFT, Gaming and Launchpad) is not DeFi.
export const VENUE_CATEGORY_RX = /.\blaunchpad$|launchpool|\bido\b|\btge\b|\bindex$|portfolio$|ecosystem$|airdrop|spotlight|picks$|affiliated/i;
const DIVISIONS = [
  ['Meme', /\bmeme/i],
  ['AI', /artificial intelligence|\bai\b|\bai agents?\b/i],
  ['DeFi', /decentralized finance|\bdefi\b|\bdex\b|decentralized exchange|lending|perpetuals?\b|derivatives|\byield\b/i],
  ['Infrastructure', /\bdepin\b|infrastructure|\boracles?\b|\bwallets?\b|interoperability|\bstorage\b|\blayer [12]\b|zero knowledge|\bprivacy\b/i],
  ['Gaming and NFT', /\bgaming\b|gamefi|\bnfts?\b|metaverse|play to earn/i],
];
const LAUNCHPAD_RX = /^launchpad$/i;
export const DIVISION_NAMES = [...DIVISIONS.map(d => d[0]), 'Other'];
export function divisionOf(categories) {
  const cats = (categories || []).filter(c => typeof c === 'string' && !VENUE_CATEGORY_RX.test(c.trim()));
  for (const [name, rx] of DIVISIONS) if (cats.some(c => rx.test(c))) return name;
  if (cats.some(c => LAUNCHPAD_RX.test(c.trim()))) return 'DeFi';
  return 'Other';
}

// Other chains a coin lives on, from its coins/list platforms (non empty addresses, not Solana). Holder
// counts come from the Solana mint only, so a row whose coin also lives elsewhere says so (review of
// 2026-12-14: ELIZAOS has about 55% of its holders on Solana).
export function otherChainsOf(platforms) {
  if (!platforms || typeof platforms !== 'object') return [];
  return Object.entries(platforms).filter(([k, v]) => k && k !== 'solana' && typeof v === 'string' && v.trim()).map(([k]) => k).sort();
}
// display names of CoinGecko platform ids; any other id is shown in title case
const CHAIN_NAMES = {
  ethereum: 'Ethereum', base: 'Base', 'binance-smart-chain': 'BNB Chain', 'arbitrum-one': 'Arbitrum', 'polygon-pos': 'Polygon',
  avalanche: 'Avalanche', 'optimistic-ethereum': 'Optimism', sui: 'Sui', 'the-open-network': 'TON', tron: 'Tron', hyperevm: 'HyperEVM',
  hyperliquid: 'Hyperliquid', sonic: 'Sonic', unichain: 'Unichain', abstract: 'Abstract', starknet: 'Starknet', 'near-protocol': 'NEAR',
  aptos: 'Aptos', 'sei-v2': 'Sei', berachain: 'Berachain', linea: 'Linea', zksync: 'zkSync', blast: 'Blast', mantle: 'Mantle',
  scroll: 'Scroll', 'manta-pacific': 'Manta Pacific', xdai: 'Gnosis', fantom: 'Fantom', cronos: 'Cronos', ronin: 'Ronin',
  'world-chain': 'World Chain', osmosis: 'Osmosis', 'energi': 'Energi', 'neon-evm': 'Neon EVM', 'eclipse': 'Eclipse', 'sonic-svm': 'Sonic SVM',
};
export const chainName = id => CHAIN_NAMES[id] || String(id).split('-').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
export const chainList = names => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// A saved universe (data/universe/<week>.json) from before divisions skipped venue categories and
// before rows named their other chains: fill in each token's categories (from its cached coin record),
// its division under today's rule, and its other chains (from the cached coin list). Reads only what is
// given; returns the number of tokens that changed. categoriesOf(id) and platformsOf(id) return null
// when the cache has nothing.
export function refreshUniverseTokens(tokens, { categoriesOf = () => null, platformsOf = () => null } = {}) {
  let changed = 0;
  for (const t of tokens || []) {
    const before = JSON.stringify([t.division, t.categories, t.otherChains]);
    let cats = Array.isArray(t.categories) ? t.categories : categoriesOf(t.id);
    if (Array.isArray(cats)) { cats = cats.filter(c => typeof c === 'string'); t.categories = cats; t.division = divisionOf(cats); }
    if (!Array.isArray(t.otherChains)) { const p = platformsOf(t.id); if (p) t.otherChains = otherChainsOf(p); }
    if (JSON.stringify([t.division, t.categories, t.otherChains]) !== before) changed++;
  }
  return changed;
}

// coin id -> { mint, native } from coins/list?include_platform=true
export function mintMap(list) {
  const out = new Map();
  for (const c of list || []) {
    const p = c && c.platforms;
    if (!p || typeof p !== 'object' || !p.solana) continue;
    const mint = String(p.solana).trim();
    if (!isAddress(mint)) continue;
    out.set(c.id, { mint, native: Object.keys(p)[0] === 'solana', symbol: c.symbol, name: c.name, otherChains: otherChainsOf(p) });
  }
  return out;
}

// Pages of one category until a page's last row is below the market cap floor or the page is short.
export async function fetchCategory(getPage, category, { minMarketCap = RULES.minMarketCap, maxPages = RULES.maxPages } = {}) {
  const rows = [];
  let pages = 0;
  for (let page = 1; page <= maxPages; page++) {
    const j = await getPage(category, page);
    pages++;
    if (!Array.isArray(j)) throw new Error(`coins/markets ${category} page ${page} did not return a list`);
    rows.push(...j);
    const last = j[j.length - 1];
    if (j.length < 250 || !last || !(last.market_cap >= minMarketCap)) break;
  }
  return { rows, pages };
}

// Step 3: candidates from the market rows and the mint map. Returns rows sorted by market cap with
// the counts at each step, and the mints claimed by two coins (the smaller one is dropped and logged).
export function selectCandidates(rowsByCategory, mints, rules = RULES) {
  const union = new Map();
  for (const rows of Object.values(rowsByCategory)) for (const r of rows) if (r && r.id && !union.has(r.id)) union.set(r.id, r);
  const listed = [...union.values()];
  const withMint = listed.filter(r => mints.has(r.id));
  const native = withMint.filter(r => mints.get(r.id).native);
  const bigEnough = native.filter(r => r.market_cap >= rules.minMarketCap);
  const liquid = bigEnough.filter(r => r.total_volume >= rules.minVolume24h);
  // two coins mapped to the same mint: keep the higher market cap
  const byMint = new Map(), duplicates = [];
  for (const r of liquid.sort((a, b) => b.market_cap - a.market_cap)) {
    const mint = mints.get(r.id).mint;
    if (byMint.has(mint)) { duplicates.push({ mint, kept: byMint.get(mint).id, dropped: r.id }); continue; }
    byMint.set(mint, r);
  }
  const candidates = [...byMint.values()].map(r => ({ ...r, mint: mints.get(r.id).mint }));
  const steps = [
    { step: 'listed_in_categories', count: listed.length },
    { step: 'with_solana_mint', count: withMint.length },
    { step: 'home_chain_solana', count: native.length },
    { step: 'market_cap_floor', count: bigEnough.length },
    { step: 'volume_floor', count: liquid.length },
    { step: 'candidates', count: candidates.length },
  ];
  return { candidates, steps, duplicates };
}

// Step 4 for one coin from its coins/{id} answer.
export function classifyCoin(coin) {
  if (!coin || typeof coin !== 'object') return { keep: false, reason: 'no_metadata' };
  if (coin.asset_platform_id !== 'solana') return { keep: false, reason: 'not_native_solana', detail: coin.asset_platform_id || null };
  const cats = (coin.categories || []).filter(c => typeof c === 'string');
  const governance = cats.some(c => GOVERNANCE_RX.test(c));
  const hit = cats.find(c => EXCLUDE_RX.test(c) && !EXCLUDE_EXCEPT_RX.test(c) && !(governance && SECTOR_RX.test(c)));
  if (hit) return { keep: false, reason: 'excluded_category', detail: hit };
  if (coin.id && Object.prototype.hasOwnProperty.call(REVIEWED_EXCLUDE, coin.id)) return { keep: false, reason: 'excluded_wrapper', detail: REVIEWED_EXCLUDE[coin.id] };
  if (coin.id && Object.prototype.hasOwnProperty.call(OFFENSIVE_EXCLUDE, coin.id)) return { keep: false, reason: 'excluded_offensive', detail: OFFENSIVE_EXCLUDE[coin.id] };
  if (typeof coin.name === 'string' && NAME_EXCLUDE_RX.test(coin.name)) return { keep: false, reason: 'excluded_wrapper', detail: `Wrapper by name: ${coin.name}` };
  return { keep: true, division: divisionOf(cats), categories: cats };
}

// errors that stop the whole run instead of failing one token: the call caps and the outage stop
export const isCapError = e => e instanceof Error && (e.stop === true || /CG_PROJECT_CAP|CG_MONTHLY_CAP/.test(e.message));

// The report stops and writes nothing (spec 10) when the universe step went wrong: no candidates or
// no tracked token at all (an empty coins/list or markets answer), more than maxFailShare of the coin
// records failed to load, or far fewer tokens than the last board (below minShare of it) without
// allowShrink. Returns null when the universe is fine, or the reason as text.
export function universeProblem(uni, { previousTracked = null, maxFailShare = 0.10, minShare = 0.5, allowShrink = false } = {}) {
  const tracked = uni.tokens.length;
  if (!uni.candidates) return 'the CoinGecko category pages gave no candidates (an empty coins/list or markets answer?)';
  if (uni.failed.length > maxFailShare * uni.candidates) return `the coin records of ${uni.failed.length} of ${uni.candidates} candidates could not be read (more than ${Math.round(maxFailShare * 100)}%)`;
  if (!tracked) return 'no token is left to track';
  if (!allowShrink && previousTracked && tracked < minShare * previousTracked) return `only ${tracked} tokens are left to track, against ${previousTracked} on the last board (run again with --allow-shrink if that is real)`;
  return null;
}

// The whole universe. api: { getCoinsList, getMarketsPage, getCoin } (injected so tests run offline).
export async function buildUniverse(api, { rules = RULES, log = () => {}, mapLimit, concurrency = 6, beforeCoins = null } = {}) {
  const list = await api.getCoinsList();
  const mints = mintMap(list);
  const rowsByCategory = {};
  let pages = 0;
  for (const cat of rules.categories) {
    const r = await fetchCategory(api.getMarketsPage, cat, { minMarketCap: rules.minMarketCap, maxPages: rules.maxPages });
    rowsByCategory[cat] = r.rows;
    pages += r.pages;
    log(`universe: ${cat} ${r.pages} pages, ${r.rows.length} rows`);
  }
  const { candidates, steps, duplicates } = selectCandidates(rowsByCategory, mints, rules);
  for (const d of duplicates) log(`universe: mint ${d.mint} claimed by ${d.kept} and ${d.dropped}; kept ${d.kept}`);
  if (beforeCoins) await beforeCoins(candidates);
  const run = mapLimit || (async (items, n, fn) => { const out = []; for (let i = 0; i < items.length; i++) out.push(await fn(items[i], i)); return out; });
  const results = await run(candidates, concurrency, async c => {
    try { return { c, coin: await api.getCoin(c.id) }; } catch (e) {
      // the call caps stop the whole run: they are not one coin's failure
      if (isCapError(e)) throw e;
      return { c, error: e };
    }
  });
  const kept = [], excluded = [], failed = [];
  for (const { c, coin, error } of results) {
    if (error) { failed.push({ id: c.id, mint: c.mint, symbol: c.symbol, name: c.name, reason: 'fetch_failed', status: error.status || null }); continue; }
    const k = classifyCoin(coin);
    if (!k.keep) { excluded.push({ id: c.id, mint: c.mint, symbol: c.symbol, reason: k.reason, detail: k.detail ?? null }); continue; }
    kept.push({
      id: c.id, mint: c.mint, symbol: String(c.symbol || '').toUpperCase(), name: c.name,
      image: cleanImage(coin.image && coin.image.large) || cleanImage(coin.image && coin.image.small) || cleanImage(c.image),
      marketCap: c.market_cap, volume24h: c.total_volume, division: k.division, categories: k.categories,
      otherChains: (mints.get(c.id) && mints.get(c.id).otherChains) || [],
    });
  }
  kept.sort((a, b) => b.marketCap - a.marketCap);
  const capped = kept.slice(0, rules.cap);
  steps.push(
    { step: 'not_native_solana', count: excluded.filter(e => e.reason === 'not_native_solana').length },
    { step: 'excluded_category', count: excluded.filter(e => e.reason === 'excluded_category').length },
    { step: 'excluded_wrapper', count: excluded.filter(e => e.reason === 'excluded_wrapper').length },
    { step: 'excluded_offensive', count: excluded.filter(e => e.reason === 'excluded_offensive').length },
    { step: 'metadata_failed', count: failed.length },
    { step: 'over_cap', count: kept.length - capped.length },
    { step: 'tracked', count: capped.length },
  );
  return { tokens: capped, excluded, failed, steps, duplicates, pages, candidates: candidates.length };
}
