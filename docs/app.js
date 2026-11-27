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
const num = (value, digits = 2) => (Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : '-');
const pct = (value, digits = 1) => (Number.isFinite(Number(value)) ? `${Number(value).toFixed(digits)}%` : '-');
const money = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '-';
  return `$${number.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const signed = (value, digits = 2) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '-';
  return `${number >= 0 ? '+' : ''}${number.toFixed(digits)}`;
};
const time = (value) => (value ? new Date(value).toLocaleTimeString() : 'never');

function setLink(id, live, label) {
  const node = el(id);
  node.textContent = live ? `LIVE / ${label}` : label;
  node.classList.toggle('live', Boolean(live));
  node.classList.toggle('down', !label.startsWith('WAIT') && label !== 'NONE');
}

function renderSources(state) {
  const markets = state.markets || [];
  const books = markets.filter((market) => market.book).length;
  const spots = Object.keys(state.spot || {}).length;
  setLink('gammaLink', markets.length > 0, markets.length ? `${markets.length} markets` : 'WAITING');
  setLink('clobLink', books > 0, books ? `${books} books` : 'WAITING');
  setLink('spotLink', spots > 0, spots ? `${spots} prices` : 'WAITING');
}

function renderStatus(state) {
  const running = state.status === 'running';
  el('statusPill').textContent = state.status.toUpperCase();
  el('statusPill').classList.toggle('live', running);
  el('feedValue').textContent = running ? 'running' : 'stopped';
  el('feedDetail').textContent = `${(state.markets || []).length} books / ${(state.errors || []).length} errors`;
  el('spotValue').textContent = state.spot?.btc ? `$${num(state.spot.btc)}` : '-';
  el('deltaValue').textContent = `BTC delta vs window open: ${signed(state.btcDeltaUsd || 0)}`;
  el('signalValue').textContent = state.decision?.action || 'HOLD';
  el('signalValue').classList.toggle('live', state.decision?.action === 'FUND');
  el('signalValue').classList.toggle('warn', state.decision?.action !== 'FUND');
  el('signalReason').textContent = state.decision?.leg
    ? `${state.decision.leg} / ${state.decision.reason}`
    : (state.decision?.reason || 'feed_not_started');
  el('windowValue').textContent = state.epoch ? `${state.secondsIntoWindow}s / ${state.windowSeconds || 300}s` : '-';
  el('strategyValue').textContent = `${state.strategy || 'quant_tree'} / orders ${state.ordersEnabled ? 'on' : 'off'}`;
  el('updatedAt').textContent = state.updatedAt ? `Updated ${time(state.updatedAt)}` : 'Waiting for first poll';
  el('heartbeat').textContent = state.updatedAt ? `Heartbeat ${time(state.updatedAt)}` : 'No heartbeat yet';
  el('marketCount').textContent = `${(state.markets || []).length} markets`;
  el('errorCount').textContent = `${(state.errors || []).length} errors`;
  el('startBtn').disabled = running;
  el('stopBtn').disabled = !running;
}

function renderModel(state) {
  const p = state.probabilities || {};
  const model = state.model || {};
  const edge = Number(p.modelUp || 0) - Number(p.marketUp || 0);
  el('logitValue').textContent = `logit ${num(p.logit, 4)}`;
  el('marketUp').textContent = pct(p.marketUp);
  el('modelUp').textContent = pct(p.modelUp);
  el('modelEdge').textContent = `${signed(edge)} pp`;
  el('modelEdge').classList.toggle('positive', edge > 0);
  el('modelEdge').classList.toggle('negative', edge < 0);
  el('modelValue').textContent = `${model.trees || 0} trees`;
  el('modelDetail').textContent = `${model.sampleCount || 0} settlements / trained ${time(model.trainedAt)}`;

  const features = Object.entries(state.features || {});
  el('featureList').innerHTML = features.length
    ? features.map(([name, value]) => `<span class="chip">${escapeHtml(name)} <b>${escapeHtml(num(value, 4))}</b></span>`).join('')
    : '<span class="chip ghost">waiting for feed</span>';
}

function renderRanked(rows, config) {
  const tbody = el('rankedRows');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty">No positive turnover entries. Capital stays idle.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((row) => `<tr>
    <td>${escapeHtml((row.asset || '').toUpperCase())}</td>
    <td><span class="tag ${String(row.leg).toLowerCase()}">${escapeHtml(row.leg)}</span></td>
    <td class="num">${num(row.priceCents, 0)}c</td>
    <td class="num">${pct(row.pWin * 100)}</td>
    <td class="num ${row.edge > 0 ? 'positive' : 'negative'}">${signed(row.edge, 3)}</td>
    <td class="num">${num(row.tauMinutes, 2)}m</td>
    <td class="num strong">${num(row.score, 4)}</td>
    <td class="num">${row.allocation > 0 ? money(row.allocation) : '-'}</td>
  </tr>`).join('');
  const capital = Number(config?.quant?.availableCapitalUsdc || 0);
  el('capitalValue').textContent = `${money(capital)} available`;
}

function renderMarkets(markets) {
  const tbody = el('marketRows');
  if (!markets.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty">No active books returned.</td></tr>';
    return;
  }
  tbody.innerHTML = markets.map((market) => {
    const book = market.book || { bestBid: 0, bestAsk: 0 };
    const edge = Number(market.modelUpPct || 0) - Number(market.upPct || 0);
    return `<tr>
      <td>${escapeHtml((market.slug || '').split('-')[0].toUpperCase())}</td>
      <td>${escapeHtml(market.question)}</td>
      <td class="num">${pct(market.upPct)}</td>
      <td class="num">${pct(market.downPct)}</td>
      <td class="num">${pct(market.modelUpPct)}</td>
      <td class="num ${edge > 0 ? 'positive' : 'negative'}">${signed(edge)} pp</td>
      <td class="num">${num(book.bestBid)}</td>
      <td class="num">${num(book.bestAsk)}</td>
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
        const stamp = time(line.at || Date.now());
        return `<div class="log-line ${escapeHtml(line.level)}"><span class="time">${escapeHtml(stamp)}</span>${escapeHtml(line.message)}</div>`;
      }).join('')
    : '<div class="empty">No log lines yet.</div>';
}

function renderOffline(error) {
  el('statusPill').textContent = 'OFFLINE';
  el('statusPill').classList.remove('live');
  el('feedValue').textContent = 'unreachable';
  el('feedDetail').textContent = error.message;
  el('heartbeat').textContent = 'Start npm start on this laptop';
  el('updatedAt').textContent = error.message;
  ['gammaLink', 'clobLink', 'spotLink'].forEach((id) => {
    el(id).textContent = 'NO LOCAL MACHINE';
    el(id).classList.remove('live');
    el(id).classList.add('down');
  });
}

async function load() {
  try {
    const [state, ranked, config] = await Promise.all([
      api('/api/status'),
      api('/api/ranked'),
      api('/api/config'),
    ]);
    renderStatus(state);
    renderSources(state);
    renderModel(state);
    renderRanked(ranked, config);
    renderMarkets(state.markets || []);
    renderLogs(state.logs || [], state.errors || []);
  } catch (error) {
    renderOffline(error);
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
