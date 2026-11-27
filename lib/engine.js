'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { chooseSignal, entryWindow, toNumber, windowEpoch } = require('./core');
const { snapshot } = require('./polymarket');

class Machine {
  constructor(config, root = process.cwd()) {
    this.config = config;
    this.root = root;
    this.reference = {};
    this.timer = null;
    this.logs = [];
    this.state = {
      status: 'stopped',
      mode: 'observe',
      ordersEnabled: false,
      strategy: config.strategy?.name || 'btc_momentum',
      assets: config.assets || ['btc'],
      pollIntervalMs: toNumber(config.pollIntervalMs, 5000),
      epoch: 0,
      secondsIntoWindow: 0,
      spot: {},
      reference: {},
      btcDeltaUsd: 0,
      decision: { action: 'HOLD', leg: null, reason: 'feed_not_started' },
      markets: [],
      errors: [],
      updatedAt: 0,
    };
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
    this.log('info', 'Observe feed started. Live orders are disabled.');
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
    this.log('info', 'Observe feed stopped.');
    return this.publicStatus();
  }

  async refresh() {
    await this.tick();
    return this.publicStatus();
  }

  async tick() {
    const data = await snapshot(this.config);
    const epoch = data.epoch;
    const nowSec = Math.floor(Date.now() / 1000);
    const secondsIntoWindow = Math.max(0, nowSec - epoch);

    for (const asset of this.config.assets || []) {
      const key = `${asset}:${epoch}`;
      if (this.reference[key] === undefined && data.spot[asset]) {
        this.reference[key] = data.spot[asset];
      }
    }

    const btcMarket = data.markets.find((market) => market.slug.startsWith('btc-'));
    const btcRef = this.reference[`btc:${epoch}`] || 0;
    const btcSpot = data.spot.btc || 0;
    const btcDeltaUsd = btcRef && btcSpot ? btcSpot - btcRef : 0;

    let decision = { action: 'HOLD', leg: null, reason: 'no_btc_market' };
    if (btcMarket) {
      const cfg = this.config.strategy || {};
      const signal = chooseSignal({
        strategy: cfg.name,
        side: cfg.side,
        tradeLeg: cfg.tradeLeg || 'both',
        config: cfg,
        btcDeltaUsd,
        upPct: btcMarket.upPct,
        downPct: btcMarket.downPct,
      });
      const window = entryWindow({
        config: cfg,
        secondsIntoWindow,
        betsThisWindow: 0,
      });
      if (signal.action === 'SIGNAL' && window.ok) {
        decision = signal;
      } else {
        decision = {
          action: 'HOLD',
          leg: null,
          reason: signal.action !== 'SIGNAL' ? signal.reason : window.reason,
        };
      }
    }

    this.state = {
      ...this.state,
      epoch,
      secondsIntoWindow,
      spot: data.spot,
      reference: Object.fromEntries(
        Object.entries(this.reference).filter(([key]) => key.endsWith(`:${epoch}`)),
      ),
      btcDeltaUsd: Number(btcDeltaUsd.toFixed(2)),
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
      strategy: this.config.strategy?.name || 'btc_momentum',
      logs: this.logs.slice(0, 40),
    };
  }
}

function loadConfig(root = process.cwd()) {
  const file = path.join(root, 'config', 'machine.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

module.exports = { Machine, loadConfig, windowEpoch };
