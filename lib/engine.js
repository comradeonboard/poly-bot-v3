'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { clamp, toNumber, windowEpoch } = require('./core');
const { QuantTreeEnsemble, logit } = require('./ensemble');
const { buildFeatures, featureMap } = require('./features');
const { rankEntries } = require('./turnover');
const { snapshot } = require('./polymarket');

function labelFromOdds(upPct) {
  if (upPct >= 80) return 1;
  if (upPct <= 20) return 0;
  return null;
}

class Machine {
  constructor(config, root = process.cwd()) {
    this.config = config;
    this.root = root;
    this.reference = {};
    this.priceHistory = {};
    this.pendingSamples = {};
    this.timer = null;
    this.logs = [];
    this.modelPath = path.join(root, 'data', 'ensemble.json');
    this.ensemble = this.loadModel();
    this.lastTrainedCount = this.ensemble.samples.length;
    this.state = {
      status: 'stopped',
      mode: 'observe',
      ordersEnabled: false,
      strategy: config.strategy?.name || 'quant_tree',
      assets: config.assets || ['btc'],
      pollIntervalMs: toNumber(config.pollIntervalMs, 5000),
      epoch: 0,
      secondsIntoWindow: 0,
      spot: {},
      reference: {},
      btcDeltaUsd: 0,
      features: {},
      probabilities: { marketUp: 50, marketDown: 50, modelUp: 50, modelDown: 50, logit: 0 },
      model: { trees: 0, sampleCount: 0, trainedAt: 0 },
      ranked: [],
      decision: { action: 'HOLD', leg: null, reason: 'feed_not_started' },
      markets: [],
      errors: [],
      updatedAt: 0,
    };
  }

  loadModel() {
    try {
      if (fs.existsSync(this.modelPath)) {
        return QuantTreeEnsemble.fromJSON(JSON.parse(fs.readFileSync(this.modelPath, 'utf8')));
      }
    } catch {
      // A corrupt model must not stop the feed. Start fresh.
    }
    return new QuantTreeEnsemble(this.config.quant || {});
  }

  saveModel() {
    try {
      fs.mkdirSync(path.dirname(this.modelPath), { recursive: true });
      fs.writeFileSync(this.modelPath, JSON.stringify(this.ensemble.toJSON()));
    } catch (error) {
      this.log('warn', `Could not save model: ${error.message}`);
    }
  }

  log(level, message) {
    const line = { at: Date.now(), level, message };
    this.logs.unshift(line);
    if (this.logs.length > 120) this.logs.length = 120;
    console.log(`[${level}] ${message}`);
    const file = this.config.logFile;
    if (file) {
      const target = path.isAbsolute(file) ? file : path.join(this.root, file);
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.appendFileSync(target, `${new Date(line.at).toISOString()} ${level} ${message}\n`);
      } catch {
        // Logging must never stop the feed.
      }
    }
  }

  async start() {
    if (this.state.status === 'running') return this.publicStatus();
    this.state.status = 'running';
    this.log('info', 'Quant Tree Turnover feed started. Live orders are disabled.');
    await this.tick();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.tick().catch((error) => {
        this.state.errors = [error.message];
        this.log('error', `Poll failed: ${error.message}`);
      });
    }, this.state.pollIntervalMs);
    return this.publicStatus();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.state.status = 'stopped';
    this.log('info', 'Quant Tree Turnover feed stopped.');
    return this.publicStatus();
  }

  async refresh() {
    await this.tick();
    return this.publicStatus();
  }

  settlePending(epoch) {
    const quant = this.config.quant || {};
    let added = 0;
    for (const [slug, sample] of Object.entries(this.pendingSamples)) {
      if (sample.epoch >= epoch) continue;
      const label = labelFromOdds(sample.upPct);
      if (label !== null) this.ensemble.addSample({ ...sample, label });
      delete this.pendingSamples[slug];
      added += 1;
    }
    if (!added) return;

    const interval = Math.max(1, Math.round(toNumber(quant.retrainEverySamples, 24)));
    const grown = this.ensemble.samples.length - this.lastTrainedCount;
    if (grown >= interval && this.ensemble.train()) {
      this.lastTrainedCount = this.ensemble.samples.length;
      this.saveModel();
      this.log('info', `Tree ensemble retrained with ${this.ensemble.samples.length} settlements`);
    }
  }

  async tick() {
    const data = await snapshot(this.config);
    const epoch = data.epoch;
    const windowSeconds = Math.max(1, toNumber(this.config.windowSeconds, 300));
    const nowSec = Math.floor(Date.now() / 1000);
    const secondsIntoWindow = clamp(nowSec - epoch, 0, windowSeconds);
    const secondsRemaining = Math.max(0, windowSeconds - secondsIntoWindow);
    if (this.state.epoch && epoch !== this.state.epoch) this.settlePending(epoch);

    const quant = this.config.quant || {};
    const maxHistory = Math.max(10, Math.round(toNumber(quant.maxHistory, 80)));
    for (const asset of this.config.assets || []) {
      const key = `${asset}:${epoch}`;
      if (this.reference[key] === undefined && data.spot[asset]) {
        this.reference[key] = data.spot[asset];
      }
      const spot = data.spot[asset];
      if (spot) {
        const history = this.priceHistory[asset] || [];
        history.push(spot);
        if (history.length > maxHistory) history.splice(0, history.length - maxHistory);
        this.priceHistory[asset] = history;
      }
    }

    const btcRef = this.reference[`btc:${epoch}`] || 0;
    const btcSpot = data.spot.btc || 0;
    const btcDeltaUsd = btcRef && btcSpot ? btcSpot - btcRef : 0;

    const predictions = {};
    const candidates = [];
    let btcFeatures = {};
    let btcPrediction = { up: 0.5, down: 0.5, logit: 0 };
    let btcMarketUp = 50;
    let btcMarketDown = 50;

    for (const market of data.markets) {
      const asset = market.slug.split('-')[0].toLowerCase();
      const reference = this.reference[`${asset}:${epoch}`] || 0;
      const features = buildFeatures({
        spot: data.spot[asset] || 0,
        reference,
        history: this.priceHistory[asset] || [],
        secondsRemaining,
        windowSeconds,
        book: market.book,
      });
      const priorProbability = clamp(market.upPct / 100, 0.01, 0.99);
      const prediction = this.ensemble.predict({ features, priorProbability });
      predictions[market.slug] = prediction;

      this.pendingSamples[market.slug] = {
        epoch,
        features,
        priorLogit: logit(priorProbability),
        upPct: market.upPct,
        downPct: market.downPct,
        at: Date.now(),
      };

      market.modelUpPct = Number((prediction.up * 100).toFixed(2));
      market.modelDownPct = Number((prediction.down * 100).toFixed(2));
      market.edgeUp = Number((prediction.up * 100 - market.upPct).toFixed(2));
      market.edgeDown = Number((prediction.down * 100 - market.downPct).toFixed(2));

      if (asset === 'btc') {
        btcFeatures = featureMap(features);
        btcPrediction = prediction;
        btcMarketUp = market.upPct;
        btcMarketDown = market.downPct;
      }

      if (!market.acceptingOrders || !market.book) continue;
      const tradeLeg = String(this.config.strategy?.tradeLeg || 'both');
      for (const leg of ['UP', 'DOWN']) {
        if (tradeLeg !== 'both' && tradeLeg.toLowerCase() !== leg.toLowerCase()) continue;
        const priceCents = leg === 'UP' ? market.upPct : market.downPct;
        if (priceCents <= toNumber(this.config.strategy?.minEntryOddsPct, 0)) continue;
        if (priceCents >= toNumber(this.config.strategy?.maxEntryOddsPct, 100)) continue;
        candidates.push({
          asset,
          slug: market.slug,
          leg,
          priceCents,
          pWin: leg === 'UP' ? prediction.up : prediction.down,
          secondsToEnd: secondsRemaining,
          tauMinutes: secondsRemaining / 60 + toNumber(quant.settlementBufferMinutes, 0.5),
        });
      }
    }

    const ranked = rankEntries(candidates, {
      feePerContractUsd: quant.feePerContractUsd,
      minTurnoverScore: quant.minTurnoverScore,
      availableCapitalUsdc: quant.availableCapitalUsdc,
      maxTradeUsdc: quant.maxTradeUsdc,
      maxPositions: quant.maxPositions,
    });

    const funded = ranked.find((row) => row.allocation > 0);
    const decision = funded
      ? { action: 'FUND', leg: funded.leg, reason: `turnover ${funded.score.toFixed(4)}`, slug: funded.slug }
      : { action: 'HOLD', leg: null, reason: 'no_positive_turnover' };

    this.state = {
      ...this.state,
      epoch,
      secondsIntoWindow,
      spot: data.spot,
      reference: Object.fromEntries(
        Object.entries(this.reference).filter(([key]) => key.endsWith(`:${epoch}`)),
      ),
      btcDeltaUsd: Number(btcDeltaUsd.toFixed(2)),
      features: btcFeatures,
      probabilities: {
        marketUp: Number(btcMarketUp.toFixed(2)),
        marketDown: Number(btcMarketDown.toFixed(2)),
        modelUp: Number((btcPrediction.up * 100).toFixed(2)),
        modelDown: Number((btcPrediction.down * 100).toFixed(2)),
        logit: Number(btcPrediction.logit.toFixed(4)),
      },
      model: {
        trees: this.ensemble.trees.length,
        sampleCount: this.ensemble.samples.length,
        trainedAt: this.ensemble.trainedAt,
      },
      ranked,
      decision,
      markets: data.markets,
      errors: data.errors,
      updatedAt: data.updatedAt,
    };
    return this.state;
  }

  publicStatus() {
    return {
      ...this.state,
      ordersEnabled: false,
      strategy: this.config.strategy?.name || 'quant_tree',
      logs: this.logs.slice(0, 40),
    };
  }
}

function loadConfig(root = process.cwd()) {
  const file = path.join(root, 'config', 'machine.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

module.exports = { Machine, loadConfig, windowEpoch };
