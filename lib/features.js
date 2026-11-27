'use strict';

const { clamp, toNumber } = require('./core');

const FEATURE_NAMES = [
  'deltaPct',
  'volatility',
  'timeRemaining',
  'bookImbalance',
  'spread',
];

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function std(values) {
  if (!values.length) return 0;
  const average = mean(values);
  const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// Realized volatility as RMS return. A single return still carries information.
function volatility(values) {
  if (!values.length) return 0;
  return Math.sqrt(values.reduce((total, value) => total + value * value, 0) / values.length);
}

function returns(history) {
  const rows = [];
  for (let i = 1; i < history.length; i += 1) {
    const previous = toNumber(history[i - 1], 0);
    const current = toNumber(history[i], 0);
    if (previous > 0 && current > 0) rows.push(Math.log(current / previous));
  }
  return rows;
}

function buildFeatures(input = {}) {
  const spot = toNumber(input.spot, 0);
  const reference = toNumber(input.reference, 0);
  const windowSeconds = Math.max(1, toNumber(input.windowSeconds, 300));
  const secondsRemaining = clamp(toNumber(input.secondsRemaining, windowSeconds), 0, windowSeconds);
  const book = input.book || {};
  const bidSize = toNumber(book.bestBidSize, 0);
  const askSize = toNumber(book.bestAskSize, 0);
  const totalSize = bidSize + askSize;
  return [
    reference > 0 ? (spot - reference) / reference : 0,
    volatility(returns(input.history || [])),
    secondsRemaining / windowSeconds,
    totalSize > 0 ? (bidSize - askSize) / totalSize : 0,
    Math.max(0, toNumber(book.bestAsk, 0) - toNumber(book.bestBid, 0)),
  ];
}

function featureMap(values) {
  const result = {};
  FEATURE_NAMES.forEach((name, index) => {
    result[name] = Number(toNumber(values[index], 0).toFixed(6));
  });
  return result;
}

module.exports = { FEATURE_NAMES, buildFeatures, featureMap, mean, returns, std, volatility };
