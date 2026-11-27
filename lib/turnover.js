'use strict';

const { clamp, toNumber } = require('./core');

function contractCost(priceCents, feePerContractUsd = 0) {
  return clamp(toNumber(priceCents, 0) / 100, 0, 1) + Math.max(0, toNumber(feePerContractUsd, 0));
}

// Score = ($1 x pWin - C) / (C x tau). Capital with a negative edge is skipped.
function turnoverScore(input = {}) {
  const pWin = clamp(toNumber(input.pWin, 0), 0, 1);
  const cost = contractCost(input.priceCents, input.feePerContractUsd);
  const tau = Math.max(0.01, toNumber(input.tauMinutes, 1));
  const edge = pWin - cost;
  if (cost <= 0 || edge <= 0) {
    return {
      eligible: false,
      reason: edge <= 0 ? 'negative_edge' : 'invalid_cost',
      pWin: Number(pWin.toFixed(4)),
      cost: Number(cost.toFixed(4)),
      edge: Number(edge.toFixed(4)),
      tauMinutes: Number(tau.toFixed(2)),
      score: 0,
    };
  }
  return {
    eligible: true,
    reason: 'positive_edge',
    pWin: Number(pWin.toFixed(4)),
    cost: Number(cost.toFixed(4)),
    edge: Number(edge.toFixed(4)),
    tauMinutes: Number(tau.toFixed(2)),
    score: edge / (cost * tau),
  };
}

function rankEntries(candidates = [], options = {}) {
  const scored = candidates.map((candidate) => {
    const score = turnoverScore({ ...candidate, feePerContractUsd: options.feePerContractUsd });
    return {
      asset: candidate.asset,
      slug: candidate.slug,
      leg: candidate.leg,
      priceCents: toNumber(candidate.priceCents, 0),
      secondsToEnd: toNumber(candidate.secondsToEnd, 0),
      ...score,
      allocation: 0,
    };
  }).filter((candidate) => candidate.eligible);

  scored.sort((a, b) => b.score - a.score);

  let remaining = Math.max(0, toNumber(options.availableCapitalUsdc, 0));
  let slots = Math.max(0, Math.round(toNumber(options.maxPositions, 0)));
  const maxTrade = Math.max(0, toNumber(options.maxTradeUsdc, 0));
  const minScore = Math.max(0, toNumber(options.minTurnoverScore, 0));

  for (const candidate of scored) {
    if (slots <= 0 || remaining <= 0 || candidate.score < minScore) continue;
    const size = Math.min(maxTrade, remaining);
    if (size <= 0) continue;
    candidate.allocation = Number(size.toFixed(2));
    remaining -= size;
    slots -= 1;
  }

  return scored;
}

module.exports = { contractCost, rankEntries, turnoverScore };
