'use strict';

const LOCAL_API = 'http://127.0.0.1:3847';

function apiBase() {
  if (location.hostname.endsWith('github.io')) return LOCAL_API;
  if (location.protocol === 'file:') return LOCAL_API;
  return '';
}

async function api(pathname, options = {}) {
  const response = await fetch(apiBase() + pathname, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `HTTP ${response.status}`);
  return data;
}

const el = (id) => document.getElementById(id);

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '-';
  return `$${number.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function renderStatus(state) {
  const running = state.status === 'running';
  el('statusPill').textContent = state.status.toUpperCase();
  el('statusPill').style.color = running ? 'var(--green)' : 'var(--muted)';
  el('feedValue').textContent = running ? 'running' : 'stopped';
  el('feedDetail').textContent = `${state.markets.length} books / ${state.errors.length} errors`;
  el('spotValue').textContent = state.spot.btc ? `$${state.spot.btc.toFixed(2)}` : '-';
  el('deltaValue').textContent = `BTC delta vs window open: ${state.btcDeltaUsd >= 0 ? '+' : ''}${state.btcDeltaUsd}`;
  el('signalValue').textContent = state.decision.action;
  el('signalValue').style.color = state.decision.action === 'SIGNAL' ? 'var(--green)' : 'var(--amber)';
  el('signalReason').textContent = state.decision.leg
    ? `${state.decision.leg} / ${state.decision.reason}`
    : state.decision.reason;
  el('windowValue').textContent = state.epoch
    ? `${state.secondsIntoWindow}s into 5m`
    : '-';
  el('strategyValue').textContent = `${state.strategy} / orders disabled`;
  el('updatedAt').textContent = state.updatedAt
    ? `Updated ${new Date(state.updatedAt).toLocaleTimeString()}`
    : 'Waiting for first poll';
  el('marketCount').textContent = `${state.markets.length} markets`;
  el('errorCount').textContent = `${state.errors.length} errors`;
  el('startBtn').disabled = running;
  el('stopBtn').disabled = !running;
}

function renderMarkets(markets) {
  const tbody = el('marketRows');
  if (!markets.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty">No active books returned.</td></tr>';
    return;
  }
  tbody.innerHTML = markets.map((market) => {
    const asset = market.slug.split('-')[0].toUpperCase();
    const book = market.book || { bestBid: 0, bestAsk: 0 };
    return `<tr>
      <td>${asset}</td>
      <td>${market.question}</td>
      <td class="num">${market.upPct.toFixed(1)}%</td>
      <td class="num">${market.downPct.toFixed(1)}%</td>
      <td class="num">${book.bestBid.toFixed(2)}</td>
      <td class="num">${book.bestAsk.toFixed(2)}</td>
      <td class="num">${money(market.liquidity)}</td>
    </tr>`;
  }).join('');
}

function renderLogs(logs, errors) {
  const rows = [];
  if (errors.length) rows.push(...errors.map((message) => ({ level: 'error', message })));
  rows.push(...logs);
  el('logs').innerHTML = rows.length
    ? rows.slice(0, 40).map((line) => {
        const time = new Date(line.at || Date.now()).toLocaleTimeString();
        return `<div class="log-line ${line.level}"><span class="time">${time}</span>${line.message}</div>`;
      }).join('')
    : '<div class="empty">No log lines yet.</div>';
}

async function load() {
  try {
    const state = await api('/api/status');
    renderStatus(state);
    renderMarkets(state.markets);
    renderLogs(state.logs, state.errors);
  } catch (error) {
    el('updatedAt').textContent = `Cannot reach local feed: ${error.message}`;
  }
}

async function action(pathname) {
  try {
    await api(pathname, { method: 'POST', body: '{}' });
    await load();
  } catch (error) {
    el('updatedAt').textContent = error.message;
  }
}

el('startBtn').onclick = () => action('/api/start');
el('stopBtn').onclick = () => action('/api/stop');
el('refreshBtn').onclick = () => action('/api/refresh');

load();
setInterval(load, 5000);
