# Poly Bot v3 - Polymarket Up/Down machine

A clean Node implementation built from the README spec at
`radioman/polymarket-arbitrage-trading-bot`. That repository contains a C# WebRTC
project, not the Node bot its README describes, so v3 is a fresh build of that spec.

**Dashboard:** https://comradeonboard.github.io/poly-bot-v3/

## Update Log

Newest first. Older entries are kept and marked `(previous)` instead of being deleted.

### 2026-11-27 - Push 879f950

- feat: quant tree turnover machine console

### 2026-11-27 - Push b20f6d8 (previous)

- Initial build

### 2026-11-27 - Initial build (previous)

- Created `poly-bot-v3` from the radioman README spec.
- Added a dependency free Node server with a live Polymarket book feed on port `3847`.
- Added a dark signal console with Start feed, Stop feed and Refresh once controls.
- Added gamma market discovery for BTC, ETH, SOL and XRP 5 minute Up/Down markets.
- Added CLOB best bid and best ask display for every discovered market.
- Added CoinGecko spot prices and a BTC reference price at window open.
- Added the six strategy rules from the README as pure, testable functions.
- Added GitHub Pages deployment and the append only README update log workflow.
- Live orders are disabled in this push. No wallet key, token field or backend URL field is exposed in the UI.
## Scope right now

This is a local machine with a remote display, not a hosted bot.

- The Node service runs on this laptop and starts the feed automatically with `npm start`.
- GitHub Pages only displays the machine status. It never sends trades.
- Mode: `observe`
- Orders enabled: `false`
- Decision actions: `FUND` or `HOLD`
- Model: gradient tree ensemble over BTC delta, volatility, time remaining, book imbalance and spread
- Allocation: entries are ranked by `(pWin - cost) / (cost x tau)` and capital is assigned by score
- Trades: none
- Balances: none

A wallet connection and authenticated Polymarket CLOB order layer come in later
pushes. This avoids fake paper results and keeps the machine honest about what
is live.

## Quick start

```bash
npm start
# open http://127.0.0.1:3847
```

The dashboard can also be opened from GitHub Pages while `npm start` runs on this
laptop. It calls the local API automatically. There are no backend URL, token or
wallet fields in the page.

## Configuration

`config/machine.json` is the active config. `config/machine.example.json` is the
conservative template.

| Field | Meaning |
|---|---|
| `mode` | `observe` today. `live` will unlock only after a wallet connection exists. |
| `pollIntervalMs` | Feed polling interval, default `5000`. |
| `assets` | Up/Down assets to watch. Default `btc`, `eth`, `sol`, `xrp`. |
| `windowSeconds` | Market window length, default `300`. |
| `strategy.name` | One of the six strategies listed below. |
| `strategy.tradeLeg` | `both`, `up` or `down`. |
| `strategy.betSizeUsdc` | Planned live size, not used while orders are disabled. |
| `minSecondsIntoWindow` | Earliest entry after window open. |
| `maxSecondsIntoWindow` | Latest entry before window close. |
| `quant.nTrees` | Number of gradient trees in the ensemble. |
| `quant.learningRate` | Shrinkage applied to each tree. |
| `quant.maxDepth` | Maximum split depth per tree. |
| `quant.feePerContractUsd` | Fee added to entry cost before turnover scoring. |
| `quant.availableCapitalUsdc` | Capital available to the ranking layer. |
| `quant.maxTradeUsdc` | Cap per ranked allocation. |
| `quant.maxPositions` | Maximum entries funded in one pass. |
| `quant.minTurnoverScore` | Minimum score required before capital is assigned. |
| `quant.retrainEverySamples` | Settlements between ensemble retrains. |

## Strategies

The active strategy is `quant_tree`. The earlier signal rules remain in
`lib/core.js` as pure, tested helpers for comparison and fallback work.

| Name | Signal |
|---|---|
| `btc_momentum` | BTC above or below the window open price, with an odds fallback. |
| `odds_favorite` | Follow the side with at least `minFavoriteOddsPct`. |
| `btc_and_odds` | BTC direction and odds must agree. |
| `btc_or_odds` | BTC direction or a strong favorite is enough. |
| `contrarian` | Fade an extreme favorite when the other leg is very cheap. |
| `btc_mean_revert` | Fade a large BTC move before the window closes. |

The tree ensemble estimates `p_Up` and `p_Down` from market and spot features.
The turnover layer then ranks both legs and funds only positive-edge entries in
score order. The model persists to `data/ensemble.json` and retrains as windows
settle.

Signal rules live in `lib/core.js`. The model lives in `lib/ensemble.js`,
features in `lib/features.js` and ranking in `lib/turnover.js`. All are covered
by `npm test`. No network call is made from the decision logic.

## Architecture

- `server.js` - local HTTP server, REST API and feed autostart.
- `lib/core.js` - window math, odds gates, strategy decisions, entry window.
- `lib/polymarket.js` - Gamma discovery, CLOB books, CoinGecko spot prices.
- `lib/engine.js` - polling state machine, settlement samples and logs.
- `lib/ensemble.js` - gradient tree ensemble for `p_Up` and `p_Down`.
- `lib/features.js` - delta, volatility, time and order-book features.
- `lib/turnover.js` - capital turnover scoring and allocation ranking.
- `app/` - dashboard source of truth.
- `docs/` - generated Pages dashboard, rebuilt by `scripts/build-pages.sh`.
- `scripts/log-update.py` - append only Update Log helper.
- `.github/workflows/pages.yml` - deploy `docs/` to GitHub Pages.
- `.github/workflows/changelog.yml` - append a new Update Log entry on every push.

## API

- `GET /health`
- `GET /api/status`
- `GET /api/config`
- `GET /api/markets`
- `GET /api/logs`
- `GET /api/ranked`
- `POST /api/start`
- `POST /api/stop`
- `POST /api/refresh`

The server binds to `127.0.0.1` by default. Do not expose it to the public internet.

## Checks

```bash
npm test
npm run check
npm run build:pages
```

There is no guaranteed win rate. Market resolution uses Chainlink TWAP, while
the displayed BTC reference uses a public spot feed, so the delta is directional
context only and not the settlement price.
