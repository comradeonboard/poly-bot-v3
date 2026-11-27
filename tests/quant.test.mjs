import assert from 'node:assert/strict';
import test from 'node:test';

import { QuantTreeEnsemble, logit, sigmoid } from '../lib/ensemble.js';
import { buildFeatures, featureMap } from '../lib/features.js';
import { rankEntries, turnoverScore } from '../lib/turnover.js';

test('logit and sigmoid round trip', () => {
  const value = logit(0.72);
  assert.ok(Math.abs(sigmoid(value) - 0.72) < 1e-9);
});

test('tree ensemble learns a split from settled samples', () => {
  const model = new QuantTreeEnsemble({
    nTrees: 4,
    learningRate: 0.25,
    maxDepth: 1,
    minSamplesLeaf: 2,
  });
  for (let i = 0; i < 40; i += 1) {
    model.addSample({
      features: [i < 20 ? -0.1 : 0.1],
      label: i < 20 ? 0 : 1,
      priorLogit: 0,
    });
  }
  assert.equal(model.train(), true);
  const low = model.predict({ features: [-0.1], priorLogit: 0 });
  const high = model.predict({ features: [0.1], priorLogit: 0 });
  assert.ok(high.up > low.up, 'high feature should raise model Up probability');
  assert.ok(Math.abs(high.up + high.down - 1) < 1e-9);
});

test('turnover rewards faster capital release', () => {
  const fiveMinute = turnoverScore({ pWin: 0.54, priceCents: 52, tauMinutes: 5, feePerContractUsd: 0 });
  const fifteenMinute = turnoverScore({ pWin: 0.58, priceCents: 54, tauMinutes: 15, feePerContractUsd: 0 });
  assert.ok(fiveMinute.score > fifteenMinute.score);
  assert.ok(Math.abs(fiveMinute.edge - 0.02) < 1e-9);
});

test('negative edge entries are skipped', () => {
  const result = turnoverScore({ pWin: 0.5, priceCents: 52, tauMinutes: 5, feePerContractUsd: 0.01 });
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'negative_edge');
});

test('ranked entries allocate capital by turnover score', () => {
  const ranked = rankEntries([
    { asset: 'btc', slug: 'slow', leg: 'UP', priceCents: 54, pWin: 0.58, secondsToEnd: 900, tauMinutes: 15 },
    { asset: 'btc', slug: 'fast', leg: 'UP', priceCents: 52, pWin: 0.54, secondsToEnd: 300, tauMinutes: 5 },
  ], {
    feePerContractUsd: 0,
    availableCapitalUsdc: 10,
    maxTradeUsdc: 5,
    maxPositions: 2,
    minTurnoverScore: 0,
  });
  assert.equal(ranked[0].slug, 'fast');
  assert.equal(ranked[0].allocation, 5);
  assert.equal(ranked[1].allocation, 5);
});

test('feature vector captures price, time, volatility and book state', () => {
  const features = featureMap(buildFeatures({
    spot: 101,
    reference: 100,
    history: [100, 101],
    secondsRemaining: 150,
    windowSeconds: 300,
    book: { bestBid: 0.4, bestAsk: 0.6, bestBidSize: 100, bestAskSize: 300 },
  }));
  assert.ok(Math.abs(features.deltaPct - 0.01) < 1e-6);
  assert.equal(features.timeRemaining, 0.5);
  assert.equal(features.bookImbalance, -0.5);
  assert.equal(features.spread, 0.2);
  assert.ok(features.volatility > 0);
});
