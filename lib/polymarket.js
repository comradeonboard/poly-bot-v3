'use strict';

const { ASSET_IDS, marketSlug, parseJson, toNumber, windowEpoch } = require('./core');

const GAMMA_URL = 'https://gamma-api.polymarket.com';
const CLOB_URL = 'https://clob.polymarket.com';
const COINGECKO_URL = 'https://api.coingecko.com/api/v3/simple/price';

async function getJson(url, timeoutMs = 15000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
  return response.json();
}

function normalizeMarket(raw, requestedSlug) {
  const outcomes = parseJson(raw.outcomes, []);
  const prices = parseJson(raw.outcomePrices, []).map((value) => toNumber(value, 0) * 100);
  const tokens = parseJson(raw.clobTokenIds, []);
  const upIndex = outcomes.findIndex((name) => String(name).toLowerCase() === 'up');
  const downIndex = outcomes.findIndex((name) => String(name).toLowerCase() === 'down');
  return {
    id: String(raw.id || ''),
    slug: String(raw.slug || requestedSlug),
    question: String(raw.question || requestedSlug),
    conditionId: String(raw.conditionId || ''),
    endDate: String(raw.endDate || ''),
    upToken: String(tokens[upIndex] || ''),
    downToken: String(tokens[downIndex] || ''),
    upPct: upIndex >= 0 ? toNumber(prices[upIndex], 50) : 50,
    downPct: downIndex >= 0 ? toNumber(prices[downIndex], 50) : 50,
    liquidity: toNumber(raw.liquidity, 0),
    volume: toNumber(raw.volume, 0),
    acceptingOrders: raw.acceptingOrders !== false,
    book: null,
  };
}

async function fetchMarket(asset, epoch, windowSeconds) {
  const slug = marketSlug(asset, epoch, windowSeconds);
  const rows = await getJson(`${GAMMA_URL}/markets?slug=${encodeURIComponent(slug)}`);
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`no market for ${slug}`);
  return normalizeMarket(rows[0], slug);
}

function normalizeBook(raw) {
  const bids = (Array.isArray(raw.bids) ? raw.bids : [])
    .map((level) => ({ price: toNumber(level.price), size: toNumber(level.size) }))
    .sort((a, b) => b.price - a.price);
  const asks = (Array.isArray(raw.asks) ? raw.asks : [])
    .map((level) => ({ price: toNumber(level.price), size: toNumber(level.size) }))
    .sort((a, b) => a.price - b.price);
  return {
    bids: bids.slice(0, 8),
    asks: asks.slice(0, 8),
    bestBid: bids.length ? bids[0].price : 0,
    bestAsk: asks.length ? asks[0].price : 0,
    bestBidSize: bids.length ? bids[0].size : 0,
    bestAskSize: asks.length ? asks[0].size : 0,
  };
}

async function fetchBook(tokenId) {
  if (!tokenId) return null;
  const raw = await getJson(`${CLOB_URL}/book?token_id=${encodeURIComponent(tokenId)}`);
  return normalizeBook(raw);
}

async function fetchSpot(assets) {
  const ids = [...new Set(assets.map((asset) => ASSET_IDS[asset]).filter(Boolean))];
  if (ids.length === 0) return {};
  const raw = await getJson(`${COINGECKO_URL}?ids=${ids.join(',')}&vs_currencies=usd`, 7000);
  const spot = {};
  for (const asset of assets) {
    const id = ASSET_IDS[asset];
    if (id && raw[id]) spot[asset] = toNumber(raw[id].usd, 0);
  }
  return spot;
}

async function snapshot(config) {
  const assets = Array.isArray(config.assets) && config.assets.length ? config.assets : ['btc'];
  const windowSeconds = toNumber(config.windowSeconds, 300);
  const epoch = windowEpoch(Date.now(), windowSeconds);
  const errors = [];
  const liveMarkets = [];
  for (const asset of assets) {
    try {
      liveMarkets.push(await fetchMarket(asset, epoch, windowSeconds));
    } catch (error) {
      errors.push(`${asset}: ${error.message}`);
    }
  }

  await Promise.all(
    liveMarkets.map(async (market) => {
      try {
        market.book = await fetchBook(market.upToken);
      } catch (error) {
        errors.push(`${market.slug} book: ${error.message}`);
      }
    }),
  );

  let spot = {};
  try {
    spot = await fetchSpot(assets);
  } catch (error) {
    errors.push(`spot: ${error.message}`);
  }

  return {
    epoch,
    windowSeconds,
    markets: liveMarkets,
    spot,
    errors,
    updatedAt: Date.now(),
  };
}

module.exports = {
  CLOB_URL,
  GAMMA_URL,
  fetchBook,
  fetchMarket,
  fetchSpot,
  normalizeBook,
  normalizeMarket,
  snapshot,
};
