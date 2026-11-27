import assert from 'node:assert/strict';
import test from 'node:test';

import core from '../lib/core.js';
import polymarket from '../lib/polymarket.js';

const baseCfg = {
  minBtcDeltaUsd: 20,
  minFavoriteOddsPct: 72,
  maxEntryOddsPct: 95,
  respectBtcOnOddsFallback: true,
};

test('window and slug helpers align to five minute epochs', () => {
  const epoch = core.windowEpoch(1_795_780_800_000, 300);
  assert.equal(epoch % 300, 0);
  assert.equal(core.marketSlug('btc', epoch, 300), `btc-updown-5m-${epoch}`);
});

test('btc momentum buys up when price is above beat', () => {
  const signal = core.chooseSignal({
    strategy: 'btc_momentum',
    config: baseCfg,
    btcDeltaUsd: 25,
    upPct: 81,
    downPct: 19,
  });
  assert.equal(signal.action, 'SIGNAL');
  assert.equal(signal.leg, 'UP');
});

test('btc momentum holds when odds fall below the floor', () => {
  const signal = core.chooseSignal({
    strategy: 'btc_momentum',
    config: { ...baseCfg, minFavoriteOddsPct: 90 },
    btcDeltaUsd: 5,
    upPct: 80,
    downPct: 20,
  });
  assert.equal(signal.action, 'HOLD');
  assert.equal(signal.reason, 'no_clear_signal');
});

test('btc and odds requires both signals', () => {
  const signal = core.chooseSignal({
    strategy: 'btc_and_odds',
    config: baseCfg,
    btcDeltaUsd: 30,
    upPct: 60,
    downPct: 40,
  });
  assert.equal(signal.action, 'HOLD');
});

test('trade leg filter blocks the other side', () => {
  const signal = core.chooseSignal({
    strategy: 'btc_momentum',
    tradeLeg: 'down',
    config: baseCfg,
    btcDeltaUsd: 30,
    upPct: 90,
    downPct: 10,
  });
  assert.equal(signal.action, 'HOLD');
  assert.match(signal.reason, /trade_leg_down_blocks_up/);
});

test('entry window blocks warmup, late entries and repeat bets', () => {
  assert.equal(core.entryWindow({ config: baseCfg, secondsIntoWindow: 10 }).reason, 'warmup');
  assert.equal(core.entryWindow({ config: baseCfg, secondsIntoWindow: 280 }).reason, 'past_entry_window');
  assert.equal(core.entryWindow({ config: baseCfg, secondsIntoWindow: 100, betsThisWindow: 1 }).reason, 'max_bets');
  assert.equal(core.entryWindow({ config: baseCfg, secondsIntoWindow: 100 }).ok, true);
});

test('gamma market fields are normalized to Up and Down odds', () => {
  const market = polymarket.normalizeMarket({
    id: '1',
    slug: 'btc-updown-5m-100',
    outcomes: '["Up","Down"]',
    outcomePrices: '["0.7","0.3"]',
    clobTokenIds: '["111","222"]',
    liquidity: '4200',
  }, 'btc-updown-5m-100');
  assert.equal(market.upPct, 70);
  assert.equal(market.downPct, 30);
  assert.equal(market.upToken, '111');
  assert.equal(market.downToken, '222');
});

test('CLOB books expose the true best bid and ask', () => {
  const book = polymarket.normalizeBook({
    bids: [{ price: '0.01', size: '100' }, { price: '0.48', size: '200' }],
    asks: [{ price: '0.99', size: '100' }, { price: '0.52', size: '200' }],
  });
  assert.equal(book.bestBid, 0.48);
  assert.equal(book.bestAsk, 0.52);
});
