# Stickiest Communities

**When the price crashed, who stayed?** A weekly league table of Solana tokens ranked by how much of their holder crowd is still there after the price fell, built from CoinGecko data and sealed on Solana.

Live demo: [https://stickiest.vercel.app](https://stickiest.vercel.app), hosted on Vercel (static site plus one read only API function, see Hosting). The current board is week 51 of 2026, as of Monday 14 Dec 2026, 00:00 UTC; week 50 is in the archive. Both boards are sealed on Solana mainnet, and the Verify page checks them in your browser: [https://stickiest.vercel.app/verify/](https://stickiest.vercel.app/verify/). It also runs locally in two minutes (see Quick start).

Demo video (2 min 21 s): [https://youtu.be/7R-gdYfa4Mw](https://youtu.be/7R-gdYfa4Mw)

Data from CoinGecko: [https://www.coingecko.com](https://www.coingecko.com)

![The home page: headline of the week and the league map](docs/screenshots/home.png)

## Why it matters

Price charts are everywhere. What nobody ranks is the other half of a crash: did the people leave? CoinGecko has weekly holder counts for Solana tokens and full daily price history, and putting the two side by side tells a very different story per token.

Real numbers from the sample board in this repo (week 50 of 2026, as of Monday 7 Dec 2026, 00:00 UTC):

- OFFICIAL TRUMP peaked at 817,768 holders in the week of 20 Jan 2025. It has 694,145 now, so 84.9% of the crowd stayed, while the price fell 98.3% from its window high ($44.21 on 22 Jan 2025 to $0.734).
- MELANIA launched the same weekend and kept 73.0% (301,129 at the peak, 219,725 now) through a 99.5% price fall.
- WIF kept 99.6% of its holders through a 97.0% fall. BONK still has 1,015,204 holders, 98.8% of its peak, with the price 96.5% below its high.
- RAY lost 20.0% of its holders in a single week (flagged as a sudden drop, usually dust accounts being closed).
- PUMP set a holder record of 466,449 on 7 Dec 2026, up 6.1% in 4 weeks, while its price fell 32.8% over the same 4 weeks.
- Across the board: 282 tokens tracked, 205 ranked. The median ranked token kept 91.4% of its peak holders while its price sat 95.9% below its window high.

A trader or a community manager can see in one row whether a community survives a drawdown, a writer gets a weekly chart worth sharing, and a token team can embed its own row as a badge. Every number traces back to two CoinGecko endpoints, and the whole board is one file whose SHA-256 is written to Solana, so nobody has to trust the site that the numbers were not edited later.

## Features

- **The table** (home page): four boards in tabs. Stickiest (score order), By division (Meme, AI, DeFi, Infrastructure, Gaming and NFT, Other), Losing holders fastest (4 week holder change) and Growing while falling (holders up over 4 weeks while the price fell). Each row has position and movement against last week, kept, price fall, score, form over the last 5 weeks (W, D, L pills), holders now and the 4 week change. Search by symbol, name or full address.
- **Headline of the week** and a **league map**: every ranked token as one dot, kept against price fall, with medians, keyboard and tap support and a table view.
- **Flags, never silent**: spike, holder jump before the peak (not ranked), sudden drop, data from Oct 2024 (kept is an upper bound), launch peak, price outlier, short price history, stale data, Solana holders only, too new, small. Each one is stored in the board with its reason and dates and is listed under "Flagged and not ranked".
- **Token pages** for all 278 tokens tracked in week 51 (the latest board), and the 282 week 50 pages kept under `/weeks/2026-W50/t/`: the full mint address in monospace with a copy button, a holders against price chart (one axis, both lines indexed to their own peak, crosshair tooltip with raw values, table view), stat tiles, a plain sentence, flags explained, top 10 wallet share, and "Against the field" (this token compared with every other token at the same number of weeks after its peak).
- **Head to head** (`/vs/`): any two tokens on one chart, lined up by calendar week or by weeks after each holder peak. The link holds both full addresses.
- **The fade** (`/fade/`): the median and middle half of holders and price, week by week after the holder peak, across every token that passes the data checks.
- **Method** page with the formulas, a worked TRUMP example, the universe steps with real counts and every excluded coin with its reason.
- **Verify** page: downloads the board, computes its SHA-256 in the browser with Web Crypto and compares it with the memo read from Solana.
- **Share and embed**: 1200 x 630 and 1080 x 1080 board cards, a card per ranked token (207 for week 51, 205 for week 50), embeddable widgets (the top 10 at `/widget/` with its snippet, and `/embed/token/<mint>.html` on each token page, light and dark), and a generated 6 post text thread per week (`dist/thread/2026-W51.txt` for the latest week, never posted).
- **Archive** of weeks, light and dark themes, and a phone layout.
- **Read only JSON API** with per IP rate limiting.

![The league table with movement, form pills and flags](docs/screenshots/table.png)

## Quick start

You need Node 20.12 or newer and git. The repo ships the week 50 and week 51 boards and the built site, so the site runs without any key.

```
git clone https://github.com/chotimontheway/stickiest.git
cd stickiest
npm install
cp .env.example .env          # on Windows cmd: copy .env.example .env
npm start
```

Open [http://localhost:8822](http://localhost:8822).

Keys, only for building a new board or sealing:

- `COINGECKO_API_KEY`: a CoinGecko Pro API key (the client calls `pro-api.coingecko.com`). Needed for `npm run report`. Used only on the server side, never sent to the browser.
- `HELIUS_API_KEY`: optional, the RPC for mainnet seals. Without it the public Solana RPC is used.
- `SEAL_SECRET`: written by `npm run keygen`, only for sealing.

Put them in `.env`. If you also run Rug Detective next to this folder, `npm run setup` copies the two API keys from `../rug-detective/.env` and prints only a count, never a key.

Other commands:

```
npm test                       # 181 tests, no network
npm run report                 # fetch from CoinGecko, build this week's board, export data and rebuild the site
node src/report.mjs --dry-run  # prints an upper bound of the CoinGecko calls a run would make, writes nothing
npm run build                  # rebuild dist/ from the board files only (no API calls)
npm run keygen                 # make the seal wallet, prints only the public address
npm run seal                   # seal the oldest unsealed board on SEAL_CLUSTER
node scripts/verify.mjs 2026-W50   # keyless check of a board against its seal
```

Settings in `.env` (all optional except the key for `npm run report`): `PORT` (8822), `SEAL_CLUSTER` (`devnet` or `mainnet-beta`), `SEAL_RPC_URL`, `CG_PROJECT_CAP` (hard stop for this project's CoinGecko calls, 15000), `CG_RPM` (limiter, 240 per minute by default), `SITE_URL` (the public origin, used for canonical links, share image URLs and the thread; set it before building the copy you ship), `HOST` (127.0.0.1 by default), `TRUST_PROXY` (set to `1` only behind your own reverse proxy), `API_PER_MINUTE`. Each one is explained in `.env.example`.

## How CoinGecko API is used

Every call goes through `src/coingecko.mjs` on the server side: one shared rate limiter (240 calls per minute by default, halved after a 429), 6 tries with backoff on 429 and 5xx (400 and 404 are not retried), a monthly cap, a project cap (`CG_PROJECT_CAP`) counted in `data/usage.json`, and a disk cache in `data/cache/cg/`. The static site needs no key at all.

The six endpoints, why each is used, and how many distinct answers the sample board needed:

1. `GET /coins/list?include_platform=true`: maps each CoinGecko coin to its Solana mint and tells which chain is the coin's home (a coin whose first platform is not Solana is a bridged copy, and its Solana holder count says nothing about the coin). 1 call, cached 7 days.
2. `GET /coins/markets?vs_currency=usd&category={solana-meme-coins | solana-ecosystem}&order=market_cap_desc&per_page=250&page={n}`: the candidate list with market cap and 24 h volume, page by page until the market cap floor ($250,000). 9 calls, cached 6 hours. `category` and `ids` are never combined, because CoinGecko ignores `ids` when `category` is given.
3. `GET /coins/{id}` (no tickers, no market data): native platform, categories (for exclusions such as stablecoins, wrapped and staked tokens, and for the division), image and links. 381 calls, cached 30 days.
4. `GET /onchain/networks/solana/tokens/{mint}/holders_chart?days=max`: the weekly holder count history, Mondays 00:00 UTC, from 7 Oct 2024 or the token's launch. The heart of the product. 327 calls, cached per board date, so a rerun of the same week costs nothing.
5. `GET /coins/{id}/market_chart?vs_currency=usd&days=max&interval=daily`: daily prices for the drawdown, the 7 day and 4 week price change and the chart. 309 calls, cached per board date.
6. `GET /onchain/networks/solana/tokens/{mint}/info`: the top 10 wallet share of supply for the tokens people will look at (the top of every board and the headline tokens), stored in the board as a dated snapshot. 107 calls, cached 6 days.

Call counts during development: 1,262 CoinGecko calls in total for this project, 155 of them the probes made while writing the spec and 1,107 made while developing and running the report. The week 51 run on 14 Dec 2026 made 589 more network calls (409 answers came from the cache), 1,851 in total. The figures in the list above are the distinct answers held in the disk cache. A weekly run on a new date costs about 1 + 9 + (new coins only) + 2 per tracked token + the top 10 lookups, roughly 700 to 750 calls for 282 tokens. Before each stage the report checks the calls it still needs against `CG_PROJECT_CAP` and stops before going over it.

Endpoints tried and not used (from the probes): `holders_chart?days=30` has gaps (missing days), so the 7 day and 4 week changes use the weekly points; the onchain pools lists and megafilter only surfaced tokens that are already listed coins.

## How Solana is used

The data is about Solana tokens (holder counts per Solana mint), and every weekly board is sealed on Solana:

- The board is one canonical JSON file (keys sorted at every depth, no whitespace), `data/boards/<week>.json`, also served at `/api/boards/<week>/raw`.
- `npm run seal` sends one transaction from the project wallet with a compute budget instruction and an SPL Memo, no transfer and no other instruction. The memo is
  `stickiest/1 board <week> sha256:<64 hex> prev:<previous seal signature or genesis>`, so the seals form a chain week after week. The transaction is built and signed with Node's built in ed25519 (no Solana SDK). Its maximum fee is 37,000 lamports; the command prints the memo and the fee and asks for a yes before sending.
- `node scripts/verify.mjs <week> [--site URL] [--rpc URL]` needs no key and only Node built ins (the Verify page offers the script and the two files it imports for download, under `/verify/kit/`): it recomputes the hash, reads the seal transaction and every earlier seal named by `prev` from a public Solana RPC (never through the site), and checks the hash, week, signer, network and chain order. The Verify page does the same in the browser.
- The project signer address is

  `2ybWkr53nKbDwUeHcFFtZdyNkr3sdJRHPtLD4g71JRco`

  A memo signed by any other address does not count.
- `SEAL_CLUSTER=devnet` by default, `mainnet-beta` when the wallet is funded (about 0.01 SOL covers more than 100 seals). A devnet seal is never shown as a mainnet seal.

Status: **both boards are sealed on Solana mainnet as a chain** (14 Dec 2026), each one checked with `node scripts/verify.mjs` (Result: PASS):

- Week 50, sha256 `7ec9d297d58ab582202ed774993a9f35e568d2fab5175a26f348bdb29c3bf09a`, prev genesis, slot 481363884, transaction [CxpMTRnXpxyEaMkjsdpyQ5WoSRCWd6t2icXPPeR8Mbde3DDAJKiyPZnEgSJ4vEQxx5HquamNFdoN4wUGtjgCS4r](https://explorer.solana.com/tx/CxpMTRnXpxyEaMkjsdpyQ5WoSRCWd6t2icXPPeR8Mbde3DDAJKiyPZnEgSJ4vEQxx5HquamNFdoN4wUGtjgCS4r), fee 6,274 lamports.
- Week 51, sha256 `b3a7d22197c964a1ab06a7667e41b2a2e3cab9fa6366faa390a7703051b091aa`, prev the week 50 seal, slot 481364070, transaction [3ccKTWF7Q3wjHV98zaPRhxnQ4FcjbjKRG9YomvegEyZAoYDxA256ix76ycNcLACivWv88epCe9UYpZDMRzeim6RK](https://explorer.solana.com/tx/3ccKTWF7Q3wjHV98zaPRhxnQ4FcjbjKRG9YomvegEyZAoYDxA256ix76ycNcLACivWv88epCe9UYpZDMRzeim6RK), fee 6,918 lamports.

![The Verify page reads the week 51 seal from Solana mainnet and matches it with the hash computed in the browser](docs/screenshots/verify.png)

## Hosting

The live site runs on Vercel (project `stickiest`, production URL [https://stickiest.vercel.app](https://stickiest.vercel.app)). The screenshots in `docs/screenshots/` were taken from that production site on 14 Dec 2026. How it is set up:

- The pages, data files, cards, embeds and thread are the prebuilt `dist/` folder, served as static files by Vercel. Vercel runs no build and no install: `dist/` is built here with `npm run build` and `SITE_URL=https://stickiest.vercel.app`, so canonical links, share images and embeds use the production origin.
- The read only JSON API (`/api/*` and `/healthz`) is one Vercel function, `api/index.js`, which runs the same `createApp` as `src/server.mjs` and reads only `data/boards` and `data/seals`; `/api/seal/<week>` reads the seal transactions from the public Solana mainnet RPC (cached 10 minutes). It needs no key, and no secret is set on Vercel.
- `.vercelignore` uploads only `api`, `src`, `public`, `dist`, `data/boards`, `data/seals`, `package.json` and `vercel.json`; `.env` and keypairs never leave this machine. The CoinGecko key is used only by `npm run report` on this machine.
- `vercel.json` sets the same CSP as the local server (`frame-ancestors *` only for `/embed/`). Unlike the local server, which adds `Access-Control-Allow-Origin: *` only for `/data/` and `/embed/`, Vercel sends that header on every static file (all of them are public, read only and sent without credentials). It also sets cache lifetimes: one year for `/fonts/`, 5 minutes for `/css/` and `/js/`, one hour for `/img/` and `/cards/`, and the platform default (revalidate every time) for pages and data. API URLs with a trailing slash are rewritten to the function too, and `/healthz/` redirects to `/healthz`.
- A new week goes live by running `npm run report` here and deploying again (`npx vercel deploy --prod`).
- The API rate limit is kept in memory per function instance, so on Vercel it is per instance, not global.
- Vercel's automatic mitigation can put one address that sends a burst of requests (a few dozen API calls in parallel, or many page loads in a row) behind its Security Checkpoint for several minutes (about 9 to 15 minutes was seen on 14 Dec 2026). While it lasts, that address gets HTTP 403 with an HTML JavaScript challenge (header `X-Vercel-Mitigated: challenge`) on every path, not only the API: pages, `/data/`, `/embed/`, `/cards/` and `/healthz` included, and the 403 has no `Access-Control-Allow-Origin` header. Browsers pass the challenge; scripts, curl and link preview bots on that address get the HTML page where they expect JSON or an image. Requests from another address were served normally at the same time. `scripts/verify.mjs --site` names this case in its output; the check also runs without `--site` against a local copy of the repository. The project's firewall settings were not changed.

## Architecture

Data flow, one step per line:

1. `src/report.mjs` asks `src/coingecko.mjs` (limiter, retries, caps, disk cache) for the CoinGecko data.
2. Pure functions turn it into a board: `universe.mjs` (which tokens), `metrics.mjs` (kept, fall, score, changes), `flags.mjs`, `boards.mjs` (ranking, movement, headline) and `text.mjs` (sentences).
3. The board is written as canonical JSON to `data/boards/<week>.json`. This file is what a seal covers.
4. `export.mjs` writes summaries and per token files to `dist/data/<week>/`; `build.mjs`, `cards.mjs`, `thread.mjs` and `fade.mjs` write the static site, the PNG cards, the thread and the embeds to `dist/`.
5. `src/server.mjs` (node:http only) serves `dist/` and the read only API on port 8822.
6. `scripts/seal.mjs` with `src/seal.mjs` writes the memo to Solana; `scripts/verify.mjs` checks it against any public RPC.

- Node 20.12+ ESM, one dependency (`@resvg/resvg-js` for the PNG cards), no frontend build step. The pages are prerendered HTML enhanced by small ES modules in `public/js/` (hand written SVG charts, no chart library). Fonts are vendored (Source Serif 4, Inter, JetBrains Mono, SIL OFL); the pages use a Latin subset of Source Serif 4 renamed Stickiest Serif, as the Reserved Font Name rule asks, and the cards use the original files (see `public/fonts/README.txt`).
- API routes: `GET /api/boards`, `/api/boards/latest`, `/api/boards/:week`, `/api/boards/:week/raw`, `/api/tokens/:week/:mint`, `/api/seal/:week`, `/healthz`. All read only, inputs validated (week `YYYY-Www`, base58 mint), error text scrubbed so no key or URL can leak. The summaries and token rows are the public view of the board (`src/view.mjs`: movement as on the pages, with `moveBasis`, and token images only as absolute https URLs); `/raw` is the sealed file byte for byte. On Vercel the function answers 404 to any route that climbs out of `/api`.
- A sealed week cannot be overwritten without `--force`, and a forced rebuild must be sealed again with `prev` pointing at the old seal, so a correction stays visible in the chain.

![A token page: holders against price for OFFICIAL TRUMP](docs/screenshots/token-trump.png)

## Method

```
Kept       = holders now / holder peak
Price fall = 1 minus price now / highest daily price in the window
Score      = 100 x kept x price fall, rounded to 1 decimal
```

- Board date: the latest Monday 00:00 UTC, the time of CoinGecko's weekly holder point. The week label is its ISO week.
- Universe: Solana native coins in CoinGecko's Solana meme and Solana ecosystem categories with a market cap of at least $250,000 and 24 h volume of at least $5,000, minus stablecoins, wrapped, bridged, staked and tokenized assets. For week 50: 1,261 listed in the categories, 694 with Solana as the home chain, 358 candidates after the floors, 76 excluded, 282 tracked. For week 51: 1,264 listed, 683 with Solana as the home chain, 340 candidates, 62 excluded, 278 tracked, 207 ranked.
- The price window starts in the week the token first had 100 holders (or at its first CoinGecko price if later). Holder data begins on 7 Oct 2024, so for older tokens the window starts there.
- Stickiest ranks only tokens whose price is at least 50% below the window high. Not ranked: too new (under 12 weekly points, 31 tokens), small (peak under 2,000 holders, 16), a holder jump before the peak that looks like an airdrop or dust (19), and price fall under 50% (11). All 77 are listed with the reason.
- Movement compares with last week's published board (the archived, sealed file): position then minus position now, and NEW for a token that was not ranked on it. `npm run report` stores that movement in the new board; the week 51 board was built before this rule and stores positions rebuilt from its own series (`previous.reconstructed: true`), so the pages, `index.json`, the per token files in `/data/<week>/t/` and the API (`/api/boards/:week`, `/api/tokens/:week/:mint`) all count its movement against the published week 50 board, without changing the sealed file. Each of those answers carries `moveBasis` (`{ week, published, rebuilt }`) to say which board `rank.move` counts from. Only the sealed file itself (`/data/<week>/board.json` and `/api/boards/:week/raw`) keeps the stored values, and its `previous.positions` are the rebuilt ones. Only when there is no published board for the week before is last week rebuilt from the same series cut at the previous Monday.

The Method page of the site has every rule and threshold in full.

## Limits, stated honestly

- Holder counts are net counts from CoinGecko onchain data. If one wallet leaves and another arrives, the count does not move.
- Airdrops and dust can inflate counts. The spike and jump rules catch the obvious cases, not all of them.
- Holder history starts on 7 Oct 2024 at the earliest, so for older tokens "kept" is an upper bound and earlier price highs are not counted (flag "data from Oct 2024").
- Prices are daily points at 00:00 UTC, not intraday highs, so the fall is a little smaller than an all time high drawdown would be. Isolated daily price glitches are dropped and flagged.
- Holder counts are for the Solana mint only; a coin that also lives on other chains carries the "Solana holders only" flag.
- The universe and market caps are read when a week's board is first built, which can be some days after its Monday (the sample board was built on 14 Dec 2026 for the week of 7 Dec 2026). Its top 10 wallet snapshots were taken on that build day too, a week after its data date, and its token pages say so.
- The holder peak and the price high need not be in the same week; each token page says which came first.
- Divisions and exclusions come from CoinGecko categories plus a short reviewed list, so a misfiled coin can still slip in or out. Every excluded coin is listed on the Method page with its reason.
- A seal proves a board was not edited after it was written to Solana. It does not make the data right.
- Not financial advice.

## Tests

`npm test` runs 181 tests with `node:test` and no network: metrics and flags on real recorded CoinGecko answers (TRUMP, BONK, WIF, RAY and others in `test/fixtures/`), the universe rules, board ranking and ties, canonical JSON and hashing, the seal transaction bytes against a golden value, the verify script (PASS on a good chain, FAIL on a changed number, a wrong signer, a devnet seal shown as mainnet, a chain that runs backwards), the server routes and input validation, the Vercel function and its rewrites and upload list, and text rules over everything shipped (no em or en dashes, no shortened addresses, CoinGecko attribution on every page, no key value in any file).

## Text rules

No em or en dashes and no double hyphen punctuation anywhere in the product, and addresses are always shown in full. The one exception is third party legal text: the SIL Open Font License files in `public/fonts/` ship verbatim.

## License

MIT, see `LICENSE`. Fonts: Inter, JetBrains Mono and Source Serif 4 under the SIL Open Font License (texts in `public/fonts/`). Data from CoinGecko, [https://www.coingecko.com](https://www.coingecko.com).
