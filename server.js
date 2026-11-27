'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Machine, loadConfig } = require('./lib/engine');

const ROOT = __dirname;
const APP = path.join(ROOT, 'app');
const PORT = Number(process.env.PORT || 3847);
const HOST = process.env.HOST || '127.0.0.1';
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  'https://comradeonboard.github.io',
]);

const config = loadConfig(ROOT);
const machine = new Machine(config, ROOT);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res, file) {
  const ext = path.extname(file);
  const type = TYPES[ext] || 'application/octet-stream';
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64_000) reject(new Error('body too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      return sendFile(res, path.join(APP, 'index.html'));
    }
    if (req.method === 'GET' && (pathname === '/app.js' || pathname === '/style.css')) {
      return sendFile(res, path.join(APP, path.basename(pathname)));
    }
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, status: machine.state.status });
    }
    if (req.method === 'GET' && pathname === '/api/status') {
      return sendJson(res, 200, machine.publicStatus());
    }
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, {
        mode: config.mode,
        ordersEnabled: false,
        assets: config.assets,
        windowSeconds: config.windowSeconds,
        strategy: config.strategy,
        quant: config.quant,
        model: machine.state.model,
        note: 'Live orders require a wallet connection in a later push.',
      });
    }
    if (req.method === 'GET' && pathname === '/api/markets') {
      return sendJson(res, 200, machine.state.markets);
    }
    if (req.method === 'GET' && pathname === '/api/logs') {
      return sendJson(res, 200, machine.logs);
    }
    if (req.method === 'GET' && pathname === '/api/ranked') {
      return sendJson(res, 200, machine.state.ranked);
    }
    if (req.method === 'POST' && pathname === '/api/start') {
      await readBody(req);
      return sendJson(res, 200, await machine.start());
    }
    if (req.method === 'POST' && pathname === '/api/stop') {
      await readBody(req);
      return sendJson(res, 200, await machine.stop());
    }
    if (req.method === 'POST' && pathname === '/api/refresh') {
      await readBody(req);
      return sendJson(res, 200, await machine.refresh());
    }
    return sendJson(res, 404, { detail: 'not found' });
  } catch (error) {
    return sendJson(res, 400, { detail: error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Poly Bot v3 observe feed on http://${HOST}:${PORT}`);
  machine.start().catch((error) => {
    machine.state.errors = [error.message];
    console.error(`[error] Feed autostart failed: ${error.message}`);
  });
});

module.exports = { server, machine };
