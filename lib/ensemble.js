'use strict';

const { clamp, toNumber } = require('./core');

function sigmoid(value) {
  const z = clamp(toNumber(value, 0), -35, 35);
  return 1 / (1 + Math.exp(-z));
}

function logit(probability, floor = 0.01) {
  const p = clamp(toNumber(probability, 0.5), floor, 1 - floor);
  return Math.log(p / (1 - p));
}

function splitScore(sumG, sumH, l2) {
  return (sumG * sumG) / (sumH + l2);
}

function leafValue(gradients, hessians, indices, l2) {
  let sumG = 0;
  let sumH = 0;
  for (const index of indices) {
    sumG += gradients[index];
    sumH += hessians[index];
  }
  return sumG / (sumH + l2);
}

function leaf(gradients, hessians, indices, l2) {
  return { leaf: leafValue(gradients, hessians, indices, l2) };
}

function thresholdsFor(rows, feature, limit = 24) {
  const values = [...new Set(rows.map((row) => row.features[feature]))]
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const cuts = [];
  for (let i = 1; i < values.length; i += 1) {
    cuts.push((values[i - 1] + values[i]) / 2);
  }
  if (cuts.length <= limit) return cuts;
  const step = cuts.length / limit;
  const picked = [];
  for (let i = 0; i < limit; i += 1) picked.push(cuts[Math.floor(i * step)]);
  return picked;
}

function buildTree(rows, gradients, hessians, depth, options) {
  const indices = rows.map((_, index) => index);
  if (depth >= options.maxDepth || indices.length < options.minSamplesLeaf * 2) {
    return leaf(gradients, hessians, indices, options.l2);
  }

  let parentG = 0;
  let parentH = 0;
  for (const index of indices) {
    parentG += gradients[index];
    parentH += hessians[index];
  }
  const parentScore = splitScore(parentG, parentH, options.l2);

  let best = null;
  const featureCount = rows[0]?.features?.length || 0;
  for (let feature = 0; feature < featureCount; feature += 1) {
    for (const threshold of thresholdsFor(rows, feature)) {
      const left = [];
      const right = [];
      for (const index of indices) {
        const value = rows[index].features[feature];
        if (Number.isFinite(value) && value <= threshold) left.push(index);
        else right.push(index);
      }
      if (left.length < options.minSamplesLeaf || right.length < options.minSamplesLeaf) continue;
      let leftG = 0;
      let leftH = 0;
      for (const index of left) {
        leftG += gradients[index];
        leftH += hessians[index];
      }
      const rightG = parentG - leftG;
      const rightH = parentH - leftH;
      const gain = splitScore(leftG, leftH, options.l2)
        + splitScore(rightG, rightH, options.l2)
        - parentScore;
      if (!best || gain > best.gain) best = { gain, feature, threshold, left, right };
    }
  }

  if (!best || best.gain <= 1e-8) {
    return leaf(gradients, hessians, indices, options.l2);
  }
  return {
    feature: best.feature,
    threshold: best.threshold,
    gain: Number(best.gain.toFixed(8)),
    left: buildTree(best.left.map((index) => rows[index]), best.left.map((index) => gradients[index]), best.left.map((index) => hessians[index]), depth + 1, options),
    right: buildTree(best.right.map((index) => rows[index]), best.right.map((index) => gradients[index]), best.right.map((index) => hessians[index]), depth + 1, options),
  };
}

function treePredict(node, features) {
  if (!node) return 0;
  if (Number.isFinite(node.leaf)) return node.leaf;
  const value = features[node.feature];
  const branch = Number.isFinite(value) && value <= node.threshold ? node.left : node.right;
  return treePredict(branch, features);
}

class QuantTreeEnsemble {
  constructor(options = {}) {
    this.options = {
      nTrees: Math.max(1, Math.round(toNumber(options.nTrees, 12))),
      learningRate: clamp(toNumber(options.learningRate, 0.08), 0.001, 1),
      maxDepth: Math.max(1, Math.round(toNumber(options.maxDepth, 2))),
      minSamplesLeaf: Math.max(2, Math.round(toNumber(options.minSamplesLeaf, 8))),
      l2: Math.max(0.001, toNumber(options.l2, 1)),
      maxSamples: Math.max(100, Math.round(toNumber(options.maxSamples, 2400))),
    };
    this.trees = [];
    this.samples = [];
    this.trainedAt = 0;
  }

  addSample(sample) {
    const features = Array.isArray(sample?.features) ? sample.features.map((v) => toNumber(v, 0)) : [];
    const label = Number(sample?.label);
    const priorLogit = Number(sample?.priorLogit);
    if (features.length === 0 || !Number.isFinite(label) || !Number.isFinite(priorLogit)) return false;
    if (label !== 0 && label !== 1) return false;
    this.samples.push({ features, label, priorLogit, at: sample.at || Date.now() });
    if (this.samples.length > this.options.maxSamples) {
      this.samples.splice(0, this.samples.length - this.options.maxSamples);
    }
    return true;
  }

  train() {
    if (this.samples.length < this.options.minSamplesLeaf * 2) return false;
    const rows = this.samples;
    const scores = rows.map((row) => row.priorLogit);
    const trees = [];
    for (let index = 0; index < this.options.nTrees; index += 1) {
      const gradients = [];
      const hessians = [];
      for (let i = 0; i < rows.length; i += 1) {
        const probability = sigmoid(scores[i]);
        gradients.push(rows[i].label - probability);
        hessians.push(Math.max(1e-6, probability * (1 - probability)));
      }
      const tree = buildTree(rows, gradients, hessians, 0, this.options);
      trees.push(tree);
      for (let i = 0; i < rows.length; i += 1) {
        scores[i] += this.options.learningRate * treePredict(tree, rows[i].features);
      }
    }
    this.trees = trees;
    this.trainedAt = Date.now();
    return true;
  }

  predict(sample = {}) {
    const features = Array.isArray(sample.features) ? sample.features.map((v) => toNumber(v, 0)) : [];
    let score = logit(sample.priorProbability === undefined ? 0.5 : sample.priorProbability);
    if (Number.isFinite(sample.priorLogit)) score = toNumber(sample.priorLogit, score);
    for (const tree of this.trees) {
      score += this.options.learningRate * treePredict(tree, features);
    }
    const up = sigmoid(score);
    return { up, down: 1 - up, logit: score };
  }

  toJSON() {
    return {
      options: this.options,
      trees: this.trees,
      samples: this.samples,
      trainedAt: this.trainedAt,
    };
  }

  static fromJSON(data = {}) {
    const model = new QuantTreeEnsemble(data.options || {});
    model.trees = Array.isArray(data.trees) ? data.trees : [];
    model.samples = Array.isArray(data.samples) ? data.samples.slice(-model.options.maxSamples) : [];
    model.trainedAt = toNumber(data.trainedAt, 0);
    return model;
  }
}

module.exports = { QuantTreeEnsemble, buildTree, logit, sigmoid, treePredict };
