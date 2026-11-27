'use strict';

const ASSET_IDS = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  xrp: 'ripple',
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function windowEpoch(nowMs = Date.now(), windowSeconds = 300) {
  return Math.floor(Math.floor(nowMs / 1000) / windowSeconds) * windowSeconds;
}

function marketSlug(asset, epoch, windowSeconds = 300) {
  const minutes = Math.round(windowSeconds / 60);
  return `${asset}-updown-${minutes}m-${epoch}`;
}

function parseJson(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function oddsGate(legPct, cfg) {
  const min = toNumber(cfg.minEntryOddsPct, 0);
  const max = toNumber(cfg.maxEntryOddsPct, 95);
  if (legPct < min) return 'odds_too_low';
  if (legPct > max) return 'odds_too_high';
  return '';
}

function favoriteLeg(upPct, downPct, minFavoritePct) {
  if (upPct >= minFavoritePct && upPct >= downPct) return 'UP';
  if (downPct >= minFavoritePct && downPct >= upPct) return 'DOWN';
  return null;
}

// Pure decision logic from the README. No orders are sent from this module.
function chooseSignal(input = {}) {
  const strategy = String(input.strategy || 'btc_momentum');
  const side = String(input.side || 'follow_btc');
  const cfg = input.config || {};
  const btcDelta = toNumber(input.btcDeltaUsd, 0);
  const upPct = toNumber(input.upPct, 50);
  const downPct = toNumber(input.downPct, 50);
  const minDelta = toNumber(cfg.minBtcDeltaUsd, 20);
  const minFavorite = toNumber(cfg.minFavoriteOddsPct, 72);
  const minContrarian = toNumber(cfg.minContrarianFavoritePct, 88);
  const maxUnderdog = toNumber(cfg.maxUnderdogOddsPct, 25);
  const respectBtc = cfg.respectBtcOnOddsFallback !== false;
  const upStrong = btcDelta >= minDelta;
  const downStrong = btcDelta <= -minDelta;

  let leg = null;
  let reason = 'no_clear_signal';

  if (strategy === 'btc_momentum') {
    if (side === 'follow_odds') {
      leg = favoriteLeg(upPct, downPct, minFavorite);
      reason = leg ? 'odds_favorite' : 'no_clear_signal';
    } else {
      if (upStrong) {
        leg = 'UP';
        reason = 'btc_above_beat';
      } else if (downStrong) {
        leg = 'DOWN';
        reason = 'btc_below_beat';
      } else if (btcDelta > 0 && upPct >= minFavorite) {
        leg = 'UP';
        reason = 'odds_fallback_up';
      } else if (btcDelta < 0 && downPct >= minFavorite) {
        leg = 'DOWN';
        reason = 'odds_fallback_down';
      } else if (!respectBtc) {
        leg = favoriteLeg(upPct, downPct, minFavorite);
        reason = leg ? 'pure_odds_favorite' : 'no_clear_signal';
      }
    }
  } else if (strategy === 'odds_favorite') {
    leg = favoriteLeg(upPct, downPct, minFavorite);
    reason = leg ? 'odds_favorite' : 'no_clear_signal';
  } else if (strategy === 'btc_and_odds') {
    if (upStrong && upPct >= minFavorite) {
      leg = 'UP';
      reason = 'btc_and_odds_up';
    } else if (downStrong && downPct >= minFavorite) {
      leg = 'DOWN';
      reason = 'btc_and_odds_down';
    }
  } else if (strategy === 'btc_or_odds') {
    if (upStrong || (upPct >= minFavorite && upPct >= downPct)) {
      leg = 'UP';
      reason = 'btc_or_odds_up';
    } else if (downStrong || (downPct >= minFavorite && downPct >= upPct)) {
      leg = 'DOWN';
      reason = 'btc_or_odds_down';
    }
  } else if (strategy === 'contrarian') {
    if (upPct >= minContrarian && downPct <= maxUnderdog) {
      leg = 'DOWN';
      reason = 'fade_expensive_up';
    } else if (downPct >= minContrarian && upPct <= maxUnderdog) {
      leg = 'UP';
      reason = 'fade_expensive_down';
    }
  } else if (strategy === 'btc_mean_revert') {
    if (downStrong) {
      leg = 'UP';
      reason = 'fade_btc_drop';
    } else if (upStrong) {
      leg = 'DOWN';
      reason = 'fade_btc_rise';
    }
  }

  const tradeLeg = String(input.tradeLeg || 'both');
  if (leg && tradeLeg !== 'both' && tradeLeg.toLowerCase() !== leg.toLowerCase()) {
    return {
      action: 'HOLD',
      leg: null,
      reason: `trade_leg_${tradeLeg}_blocks_${leg.toLowerCase()}`,
    };
  }

  if (!leg) return { action: 'HOLD', leg: null, reason };

  const legPct = leg === 'UP' ? upPct : downPct;
  const blocked = oddsGate(legPct, cfg);
  if (blocked) return { action: 'HOLD', leg: null, reason: blocked };

  return { action: 'SIGNAL', leg, reason, oddsPct: clamp(legPct, 0, 100) };
}

function entryWindow(input = {}) {
  const cfg = input.config || {};
  const secondsIntoWindow = toNumber(input.secondsIntoWindow, 0);
  const min = toNumber(cfg.minSecondsIntoWindow, 45);
  const max = toNumber(cfg.maxSecondsIntoWindow, 270);
  const bets = toNumber(input.betsThisWindow, 0);
  const maxBets = toNumber(cfg.maxBetsPerWindow, 1);
  if (secondsIntoWindow < min) return { ok: false, reason: 'warmup' };
  if (secondsIntoWindow > max) return { ok: false, reason: 'past_entry_window' };
  if (bets >= maxBets) return { ok: false, reason: 'max_bets' };
  return { ok: true, reason: 'entry_window_open' };
}

module.exports = {
  ASSET_IDS,
  chooseSignal,
  clamp,
  entryWindow,
  marketSlug,
  parseJson,
  toNumber,
  windowEpoch,
};
