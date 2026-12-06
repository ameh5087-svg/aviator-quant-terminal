/* Transparent statistical methods for Aviator Quant Terminal. Data never leaves the browser. */
(function (root) {
  'use strict';

  const CATEGORIES = [
    { key: 'blue', label: 'Blue', min: 1, max: 2, color: '#42a5ff' },
    { key: 'purple', label: 'Purple', min: 2, max: 10, color: '#a875ff' },
    { key: 'pink', label: 'Pink', min: 10, max: Infinity, color: '#ff5fa2' }
  ];
  const WEIGHTS = { purplePink: 15, pinkFrequency: 15, highPink: 20, blueReduction: 15, chains: 15, spacing: 10, distribution: 10 };
  const EPS = 1e-9;

  function parseMultipliers(text) {
    const tokens = String(text || '').match(/(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*[xX]?/g) || [];
    const values = [], rejected = 0;
    for (const token of tokens) {
      const value = Number.parseFloat(token.replace(/[xX\s,]/g, ''));
      if (Number.isFinite(value) && value >= 1) values.push(value); else rejected += 1;
    }
    return { values, rejected };
  }

  function parseCsv(text) {
    const lines = String(text || '').split(/\r?\n/).filter(Boolean);
    if (!lines.length) return [];
    const columns = lines[0].split(',').map(value => value.trim().toLowerCase());
    const index = columns.findIndex(value => ['crash_multiplier', 'multiplier', 'value'].includes(value));
    if (index < 0) return parseMultipliers(text).values;
    return lines.slice(1).map(line => Number.parseFloat((line.split(',')[index] || '').replace(/[xX,"]/g, ''))).filter(value => Number.isFinite(value) && value >= 1);
  }

  function toChronological(values, orientation) { return orientation === 'newest' ? values.slice().reverse() : values.slice(); }
  function categoryOf(value) { return CATEGORIES.find(item => value >= item.min && value < item.max) || CATEGORIES[0]; }
  function average(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
  function median(values) { if (!values.length) return 0; const sorted = values.slice().sort((a, b) => a - b), i = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2; }
  function standardDeviation(values) { if (values.length < 2) return 0; const mean = average(values); return Math.sqrt(average(values.map(value => (value - mean) ** 2))); }
  function percent(value, digits) { return `${((value || 0) * 100).toFixed(digits === undefined ? 0 : digits)}%`; }
  function formatMultiplier(value) { return `${Number(value || 0).toFixed(2)}x`; }
  function ratio(numerator, denominator) { return denominator ? numerator / denominator : null; }

  function frequency(values) {
    const counts = Object.fromEntries(CATEGORIES.map(category => [category.key, 0]));
    values.forEach(value => { counts[categoryOf(value).key] += 1; });
    const total = values.length || 1;
    const shares = Object.fromEntries(CATEGORIES.map(category => [category.key, counts[category.key] / total]));
    return { total: values.length, counts, shares, purplePink: ratio(counts.purple, counts.pink), bluePurple: ratio(counts.blue, counts.purple), bluePink: ratio(counts.blue, counts.pink) };
  }

  function categoryRanges(values) {
    return Object.fromEntries(CATEGORIES.map(category => {
      const subset = values.filter(value => categoryOf(value).key === category.key);
      const modes = mode(subset);
      return [category.key, { n: subset.length, mean: average(subset), median: median(subset), mode: modes[0] || null, min: subset.length ? Math.min(...subset) : 0, max: subset.length ? Math.max(...subset) : 0, stddev: standardDeviation(subset), p25: quantile(subset, .25), p75: quantile(subset, .75) }];
    }));
  }

  function mode(values) {
    if (!values.length) return [];
    const counts = new Map(); values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
    const top = Math.max(...counts.values()); return [...counts].filter(([, count]) => count === top).map(([value]) => value);
  }

  function quantile(values, q) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b), position = (sorted.length - 1) * q, low = Math.floor(position), high = Math.ceil(position);
    return low === high ? sorted[low] : sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  }

  function chains(values) {
    const labels = values.map(value => categoryOf(value).key), groups = [];
    if (labels.length) {
      let start = 0;
      for (let i = 1; i <= labels.length; i += 1) {
        if (i === labels.length || labels[i] !== labels[start]) { groups.push({ category: labels[start], length: i - start, start, next: labels[i] || null }); start = i; }
      }
    }
    const byCategory = Object.fromEntries(CATEGORIES.map(category => {
      const own = groups.filter(group => group.category === category.key), stacked = own.filter(group => group.length >= 2);
      const followedBy = Object.fromEntries(CATEGORIES.map(next => [next.key, 0]));
      stacked.forEach(group => { if (group.next) followedBy[group.next] += 1; });
      const completed = stacked.filter(group => group.next).length;
      return [category.key, { occurrences: own.reduce((sum, group) => sum + group.length, 0), totalStacks: stacked.length, averageLength: average(stacked.map(group => group.length)), medianLength: median(stacked.map(group => group.length)), longest: Math.max(0, ...own.map(group => group.length)), length2: stacked.filter(group => group.length === 2).length, length3: stacked.filter(group => group.length === 3).length, length4Plus: stacked.filter(group => group.length >= 4).length, followedBy, followShares: Object.fromEntries(CATEGORIES.map(next => [next.key, completed ? followedBy[next.key] / completed : 0])) }];
    }));
    return { groups, byCategory };
  }

  function spacing(values) {
    return Object.fromEntries(CATEGORIES.map(category => {
      const positions = values.map((value, index) => categoryOf(value).key === category.key ? index : -1).filter(index => index >= 0);
      const gaps = positions.slice(1).map((position, index) => position - positions[index] - 1);
      return [category.key, { observations: positions.length, gaps, average: average(gaps), median: median(gaps), min: gaps.length ? Math.min(...gaps) : 0, max: gaps.length ? Math.max(...gaps) : 0, stddev: standardDeviation(gaps) }];
    }));
  }

  function wholeNumbers(values) {
    const counts = new Map(); values.forEach(value => { const key = Math.floor(value); counts.set(key, (counts.get(key) || 0) + 1); });
    return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([value, count]) => ({ value, count, share: values.length ? count / values.length : 0 }));
  }

  function blueDecimals(values) {
    const blue = values.filter(value => categoryOf(value).key === 'blue');
    const bins = Array.from({ length: 10 }, (_, index) => ({ from: index / 10, to: (index + 1) / 10, count: 0 }));
    const decimals = blue.map(value => value - Math.floor(value));
    decimals.forEach(decimal => { bins[Math.min(9, Math.floor(decimal * 10))].count += 1; });
    return { n: blue.length, bins, average: average(decimals), below50: blue.length ? decimals.filter(value => value < .5).length / blue.length : 0, above50: blue.length ? decimals.filter(value => value >= .5).length / blue.length : 0, above70: blue.length ? decimals.filter(value => value >= .7).length / blue.length : 0, above80: blue.length ? decimals.filter(value => value >= .8).length / blue.length : 0, upperBlue: blue.length ? blue.filter(value => value >= 1.5).length / blue.length : 0 };
  }

  function transitionMatrix(values) {
    const counts = Object.fromEntries(CATEGORIES.map(from => [from.key, Object.fromEntries(CATEGORIES.map(to => [to.key, 0]))]));
    for (let i = 0; i < values.length - 1; i += 1) counts[categoryOf(values[i]).key][categoryOf(values[i + 1]).key] += 1;
    const probabilities = Object.fromEntries(CATEGORIES.map(from => { const total = Object.values(counts[from.key]).reduce((sum, value) => sum + value, 0); return [from.key, Object.fromEntries(CATEGORIES.map(to => [to.key, total ? counts[from.key][to.key] / total : null]))]; }));
    return { counts, probabilities };
  }

  function conditionalProbability(values, sequence) {
    const labels = values.map(value => categoryOf(value).key), n = sequence.length, counts = Object.fromEntries(CATEGORIES.map(category => [category.key, 0]));
    let samples = 0;
    for (let i = 0; i + n < labels.length; i += 1) if (sequence.every((item, offset) => labels[i + offset] === item)) { counts[labels[i + n]] += 1; samples += 1; }
    return { sequence, samples, counts, probabilities: Object.fromEntries(CATEGORIES.map(category => [category.key, samples ? counts[category.key] / samples : null])) };
  }

  function wilson(probability, n) {
    if (!n) return [0, 1]; const z = 1.96, denominator = 1 + z ** 2 / n, center = (probability + z ** 2 / (2 * n)) / denominator, margin = z * Math.sqrt(probability * (1 - probability) / n + z ** 2 / (4 * n ** 2)) / denominator; return [Math.max(0, center - margin), Math.min(1, center + margin)];
  }

  function targetForecast(values, target) {
    if (!values.length) return { probability: 0, baseline: 0, samples: 0, interval: [0, 1], source: 'none' };
    const last = categoryOf(values[values.length - 1]).key, samples = values.slice(0, -1).filter(value => categoryOf(value).key === last);
    const following = values.slice(1).filter((_, index) => categoryOf(values[index]).key === last);
    const baseline = values.filter(value => value >= target).length / values.length;
    const raw = following.length ? following.filter(value => value >= target).length / following.length : baseline;
    const probability = following.length ? (raw * following.length + baseline * 8) / (following.length + 8) : baseline;
    return { probability, baseline, raw, samples: samples.length, interval: wilson(probability, following.length), source: following.length ? `after ${last}` : 'baseline' };
  }

  function orderOCRWords(words) {
    const list = Array.isArray(words) ? words.slice() : [];
    const boxed = list.filter(word => word && word.bbox && Number.isFinite(Number(word.bbox.x0)) && Number.isFinite(Number(word.bbox.y0)) && Number.isFinite(Number(word.bbox.x1)) && Number.isFinite(Number(word.bbox.y1)));
    if (boxed.length < 2 || boxed.length !== list.length) return list;
    const centerY = word => (Number(word.bbox.y0) + Number(word.bbox.y1)) / 2;
    const height = word => Math.max(1, Number(word.bbox.y1) - Number(word.bbox.y0));
    const ordered = boxed.slice().sort((left, right) => centerY(left) - centerY(right) || Number(left.bbox.x0) - Number(right.bbox.x0));
    const rows = [];
    for (const word of ordered) {
      const y = centerY(word), row = rows[rows.length - 1];
      const tolerance = row ? Math.max(4, Math.min(12, (row.height + height(word)) * 0.3)) : 0;
      if (row && Math.abs(y - row.center) <= tolerance) {
        row.words.push(word);
        row.center = row.words.reduce((sum, item) => sum + centerY(item), 0) / row.words.length;
        row.height = row.words.reduce((sum, item) => sum + height(item), 0) / row.words.length;
      } else rows.push({ center: y, height: height(word), words: [word] });
    }
    return rows.flatMap(row => row.words.sort((left, right) => Number(left.bbox.x0) - Number(right.bbox.x0)));
  }

  function parseOCRWords(words, rawText, imageConfidence) {
    const detected = [];
    const ordered = orderOCRWords(words);
    const boxed = ordered.filter(word => word && word.bbox && Number.isFinite(Number(word.bbox.y0)) && Number.isFinite(Number(word.bbox.y1)));
    let ignoredOversized = false;
    let list = ordered;
    if (boxed.length >= 5) {
      const heights = boxed.map(word => Math.max(1, Number(word.bbox.y1) - Number(word.bbox.y0))).sort((a, b) => a - b);
      const medianHeight = heights[Math.floor(heights.length / 2)];
      const maximumHistoryTextHeight = medianHeight * 2.4;
      list = ordered.filter(word => {
        if (!word.bbox || !Number.isFinite(Number(word.bbox.y0)) || !Number.isFinite(Number(word.bbox.y1))) return true;
        const keep = Number(word.bbox.y1) - Number(word.bbox.y0) <= maximumHistoryTextHeight;
        if (!keep) ignoredOversized = true;
        return keep;
      });
    }
    for (let index = 0; index < list.length; index += 1) {
      const text = String(list[index].text || '').trim().replace(/,/g, '.');
      let match = text.match(/^(\d{1,4}(?:\.\d{1,2})?)[xX]$/);
      let confidence = Number(list[index].confidence);
      if (!match && /^\d{1,4}(?:\.\d{1,2})?$/.test(text) && list[index + 1] && /^[xX]$/.test(String(list[index + 1].text || '').trim())) {
        match = [text + 'x', text];
        confidence = Math.min(confidence, Number(list[index + 1].confidence));
        index += 1;
      }
      if (!match) continue;
      const value = Number(match[1]);
      if (!Number.isFinite(value) || value < 1 || value > 10000) continue;
      detected.push({ value, confidence: Number.isFinite(confidence) ? clamp(confidence, 0, 100) : clamp(Number(imageConfidence) || 0, 0, 100) });
    }
    if (detected.length) return detected;
    if (ignoredOversized) return detected;
    const text = String(rawText || '').replace(/,/g, '.');
    const expression = /\b(\d{1,4}(?:\.\d{1,2})?)\s*[xX]\b/g;
    let match;
    while ((match = expression.exec(text))) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value >= 1 && value <= 10000) detected.push({ value, confidence: clamp(Number(imageConfidence) || 0, 0, 100) });
    }
    return detected;
  }

  function sequenceDelta(previous, current, side) {
    if (!Array.isArray(previous) || !previous.length || !Array.isArray(current) || !current.length) return { matched: false, added: [] };
    const same = (left, right) => Math.abs(Number(left.value) - Number(right.value)) < .005;
    const limit = Math.min(previous.length, current.length);
    for (let overlap = limit; overlap >= Math.min(2, limit); overlap -= 1) {
      const oldPart = side === 'right' ? previous.slice(-overlap) : previous.slice(0, overlap);
      const newPart = side === 'right' ? current.slice(0, overlap) : current.slice(-overlap);
      if (oldPart.every((item, index) => same(item, newPart[index]))) {
        return { matched: true, added: side === 'right' ? current.slice(overlap) : current.slice(0, current.length - overlap) };
      }
    }
    return { matched: false, added: [] };
  }

  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }

  function walkForward(values, target) {
    if (values.length < 60) return { available: false, reason: 'Need at least 60 rounds for chronological walk-forward validation.' };
    const rows = [];
    for (let cut = 30; cut < values.length; cut += 1) {
      const prefix = values.slice(0, cut), estimate = targetForecast(prefix, target), actual = values[cut] >= target ? 1 : 0;
      rows.push({ probability: estimate.probability, baseline: estimate.baseline, actual });
    }
    const brier = average(rows.map(row => (row.probability - row.actual) ** 2)), baselineBrier = average(rows.map(row => (row.baseline - row.actual) ** 2));
    return { available: true, samples: rows.length, brier, baselineBrier, improvement: baselineBrier - brier };
  }

  function regime(values, history) {
    if (values.length < 10) return { label: 'INSUFFICIENT DATA', score: 0, contributions: [], explanation: 'At least 10 rounds are required.' };
    const local = frequency(values), all = frequency(history.length ? history : values), stack = chains(values), gaps = spacing(values), decimals = blueDecimals(values);
    const raw = {
      purplePink: local.purplePink === null ? 0 : Math.max(0, 1 - Math.abs(local.purplePink - 3) / 3),
      pinkFrequency: Math.min(1, local.shares.pink / Math.max(all.shares.pink, .03)),
      highPink: Math.min(1, values.filter(value => value >= 50).length / 2),
      blueReduction: Math.max(0, 1 - local.shares.blue / Math.max(all.shares.blue, .01)),
      chains: Math.min(1, (stack.byCategory.pink.totalStacks + stack.byCategory.purple.totalStacks) / 4),
      spacing: gaps.pink.gaps.length ? Math.min(1, 1 / Math.max(1, gaps.pink.median + 1) * 4) : 0,
      distribution: Math.min(1, .5 * (1 - local.shares.blue) + .5 * decimals.upperBlue)
    };
    const contributions = Object.entries(WEIGHTS).map(([key, weight]) => ({ key, weight, strength: raw[key], points: raw[key] * weight }));
    const score = contributions.reduce((sum, item) => sum + item.points, 0);
    const label = score >= 70 ? 'HIGH-MULTIPLIER CONDITIONS' : score >= 40 ? 'MIXED CONDITIONS' : 'LOW-MULTIPLIER CONDITIONS';
    const explanation = score >= 70 ? 'Several configured high-activity indicators are elevated. This is descriptive, not a betting signal.' : score >= 40 ? 'Indicators are mixed; the data does not strongly support either extreme regime.' : 'Blue concentration or weak pink activity dominates the current analysis window.';
    return { label, score, contributions, explanation, local, all };
  }

  function features(values) { const f = frequency(values); return { count: values.length, mean: average(values), median: median(values), stddev: standardDeviation(values), shares: f.shares, currentBucket: values.length ? categoryOf(values[values.length - 1]).key : null }; }
  function classifyRegime(profile) { if (!profile) return { label: 'Insufficient data', explanation: 'Add a valid local window.' }; return { label: profile.shares.pink >= .2 ? 'High activity' : profile.shares.blue >= .6 ? 'Low dominated' : 'Mixed', explanation: 'Compatibility summary; terminal uses the transparent weighted regime model.' }; }
  function matchingForecast(history, currentWindow, target, horizon) { const next = targetForecast(history.length ? history : currentWindow, target); const buckets = frequency(history.length ? history : currentWindow).shares; return { fallback: false, current: features(currentWindow), baselineProbability: next.baseline, effectiveSampleSize: next.samples, horizons: Array.from({ length: horizon }, (_, index) => ({ slot: index + 1, targetProbability: next.probability, intervalLow: next.interval[0], intervalHigh: next.interval[1], bucketProbabilities: buckets, p10: quantile(history, .1), p50: quantile(history, .5), p90: quantile(history, .9) })) }; }
  function confidence(forecast, backtest, historySize) { return Math.round(Math.min(85, Math.min(1, historySize / 500) * 45 + Math.min(1, (forecast.effectiveSampleSize || 0) / 30) * 35 + (backtest && backtest.available && backtest.improvement > 0 ? 5 : 0))); }

  root.AviatorCore = { CATEGORIES, BUCKETS: CATEGORIES, WEIGHTS, parseMultipliers, parseCsv, toChronological, categoryOf, bucketOf: categoryOf, average, median, standardDeviation, quantile, frequency, categoryRanges, chains, spacing, wholeNumbers, blueDecimals, transitionMatrix, conditionalProbability, targetForecast, walkForward, regime, parseOCRWords, sequenceDelta, features, classifyRegime, matchingForecast, confidence, percent, formatMultiplier };
  if (typeof module !== 'undefined') module.exports = root.AviatorCore;
}(typeof window !== 'undefined' ? window : globalThis));
