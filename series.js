/* Series engine: turns a chronological list of Aviator multipliers into OHLC bars,
   derived "price" paths and technical indicators. Pure functions, no DOM. */
(function (root) {
  'use strict';
  const C = root.AviatorCore || (typeof require !== 'undefined' ? require('./core.js') : null);

  /* ---------- Symbols: different ways of turning rounds into a price ---------- */
  const SYMBOLS = [
    { id: 'MULT', ticker: 'AVTR:MULT', name: 'Crash multiplier', description: 'Each round is a tick. Open = previous close, High/Low = extremes, Close = last multiplier of the bar.', allowLog: true, defaultLog: true, baseline: 2 },
    { id: 'EQ', ticker: 'AVTR:EQ', name: 'Flat-bet equity', description: 'Cumulative P&L of a 1-unit bet every round, cashing out at the target. Shows the house edge as a price trend.', allowLog: false, defaultLog: false, baseline: 0, param: true },
    { id: 'HEAT', ticker: 'AVTR:HEAT', name: 'Hot / cold index', description: 'Cumulative log-multiplier versus its running average (no look-ahead). Rising = rounds larger than usual.', allowLog: false, defaultLog: false, baseline: 100 },
    { id: 'HITS', ticker: 'AVTR:HITS', name: 'Hit-rate index', description: 'Cumulative (hit − expected) for rounds reaching the target, using the expanding hit rate. Rising = more hits than the running norm.', allowLog: false, defaultLog: false, baseline: 0, param: true }
  ];
  const INTERVALS = [1, 2, 3, 5, 10, 15, 20, 30, 50, 100];

  function symbolInfo(id) { return SYMBOLS.find(item => item.id === id) || SYMBOLS[0]; }
  function tickerOf(id, target) { const s = symbolInfo(id); return s.param ? `${s.ticker}${trimNum(target)}` : s.ticker; }
  function trimNum(v) { return String(Number(Number(v).toFixed(2))); }

  /* Per-round price path p[0..n]; p[0] is the level before the first round. */
  function pricePath(values, symbolId, params) {
    const target = Math.max(1.01, Number(params && params.target) || 2);
    const path = new Array(values.length + 1);
    if (symbolId === 'EQ') {
      path[0] = 0;
      for (let i = 0; i < values.length; i += 1) path[i + 1] = path[i] + (values[i] >= target ? target - 1 : -1);
    } else if (symbolId === 'HEAT') {
      const prior = 0.96, weight = 20; let sum = 0;
      path[0] = 100;
      for (let i = 0; i < values.length; i += 1) {
        const ln = Math.log(Math.min(100, Math.max(1, values[i])));
        const mu = (prior * weight + sum) / (weight + i);
        path[i + 1] = path[i] + 10 * (ln - mu);
        sum += ln;
      }
    } else if (symbolId === 'HITS') {
      const prior = 0.97 / target, weight = 20; let hits = 0;
      path[0] = 0;
      for (let i = 0; i < values.length; i += 1) {
        const expected = (prior * weight + hits) / (weight + i), hit = values[i] >= target ? 1 : 0;
        path[i + 1] = path[i] + hit - expected;
        hits += hit;
      }
    } else return null;
    return path;
  }

  function emptyCounts() { return { blue: 0, purple: 0, pink: 0 }; }

  /* records: [{value, timestamp}] chronological. size: rounds per bar. */
  function buildBars(records, symbolId, size, params) {
    const values = records.map(row => row.value), n = values.length, step = Math.max(1, Math.floor(size) || 1);
    const path = pricePath(values, symbolId, params), bars = [];
    let prevClose = null;
    for (let start = 0; start < n; start += step) {
      const end = Math.min(n, start + step) - 1, group = values.slice(start, end + 1), counts = emptyCounts();
      group.forEach(value => { counts[C.categoryOf(value).key] += 1; });
      let o, h, l, c;
      if (path) {
        const seg = path.slice(start, end + 2);
        o = seg[0]; c = seg[seg.length - 1]; h = Math.max(...seg); l = Math.min(...seg);
      } else {
        o = prevClose === null ? group[0] : prevClose; c = group[group.length - 1];
        h = Math.max(o, ...group); l = Math.min(o, ...group);
      }
      prevClose = c;
      bars.push({ o, h, l, c, start, end, n: group.length, counts, maxMult: Math.max(...group), minMult: Math.min(...group), t: records[end].timestamp || null, t0: records[start].timestamp || null });
    }
    return bars;
  }

  function heikinAshi(bars) {
    const out = []; let prevO = null, prevC = null;
    bars.forEach(bar => {
      const c = (bar.o + bar.h + bar.l + bar.c) / 4, o = prevO === null ? (bar.o + bar.c) / 2 : (prevO + prevC) / 2;
      out.push(Object.assign({}, bar, { o, c, h: Math.max(bar.h, o, c), l: Math.min(bar.l, o, c) }));
      prevO = o; prevC = c;
    });
    return out;
  }

  /* ---------- Generic indicators on number arrays (null = warm-up) ---------- */
  function sma(arr, len) {
    const out = new Array(arr.length).fill(null); let sum = 0;
    for (let i = 0; i < arr.length; i += 1) { sum += arr[i]; if (i >= len) sum -= arr[i - len]; if (i >= len - 1) out[i] = sum / len; }
    return out;
  }
  function ema(arr, len) {
    const out = new Array(arr.length).fill(null), k = 2 / (len + 1); let prev = null, seed = 0;
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i] === null || arr[i] === undefined) continue;
      if (prev === null) { seed += arr[i]; if (i >= len - 1) { prev = seed / len; out[i] = prev; } continue; }
      prev = arr[i] * k + prev * (1 - k); out[i] = prev;
    }
    return out;
  }
  function rollingStd(arr, len) {
    const out = new Array(arr.length).fill(null);
    for (let i = len - 1; i < arr.length; i += 1) { const w = arr.slice(i - len + 1, i + 1), m = C.average(w); out[i] = Math.sqrt(C.average(w.map(v => (v - m) ** 2))); }
    return out;
  }
  function bollinger(arr, len, mult) {
    const mid = sma(arr, len), sd = rollingStd(arr, len);
    return { mid, upper: mid.map((m, i) => m === null ? null : m + mult * sd[i]), lower: mid.map((m, i) => m === null ? null : m - mult * sd[i]) };
  }
  function rollingMedian(arr, len) {
    const out = new Array(arr.length).fill(null);
    for (let i = len - 1; i < arr.length; i += 1) out[i] = C.median(arr.slice(i - len + 1, i + 1));
    return out;
  }
  function rsi(arr, len) {
    const out = new Array(arr.length).fill(null); let gain = 0, loss = 0;
    for (let i = 1; i < arr.length; i += 1) {
      const d = arr[i] - arr[i - 1], g = Math.max(0, d), l = Math.max(0, -d);
      if (i <= len) { gain += g; loss += l; if (i === len) { gain /= len; loss /= len; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); } continue; }
      gain = (gain * (len - 1) + g) / len; loss = (loss * (len - 1) + l) / len;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }
  function macd(arr, fast, slow, signal) {
    const f = ema(arr, fast), s = ema(arr, slow), line = arr.map((_, i) => f[i] === null || s[i] === null ? null : f[i] - s[i]);
    const firstIdx = line.findIndex(v => v !== null), sig = new Array(arr.length).fill(null);
    if (firstIdx >= 0) { const tail = ema(line.slice(firstIdx), signal); tail.forEach((v, i) => { sig[firstIdx + i] = v; }); }
    return { macd: line, signal: sig, hist: line.map((v, i) => v === null || sig[i] === null ? null : v - sig[i]) };
  }

  /* ---------- Round-level Aviator indicators, sampled at each bar's last round ---------- */
  function sampleAtBars(perRound, bars) { return bars.map(bar => perRound[bar.end] === undefined ? null : perRound[bar.end]); }
  function hitRate(values, threshold, len) {
    const out = new Array(values.length).fill(null); let hits = 0;
    for (let i = 0; i < values.length; i += 1) { hits += values[i] >= threshold ? 1 : 0; if (i >= len) hits -= values[i - len] >= threshold ? 1 : 0; if (i >= len - 1) out[i] = hits / len * 100; }
    return out;
  }
  function roundsSince(values, threshold) {
    const out = new Array(values.length).fill(null); let last = -1;
    for (let i = 0; i < values.length; i += 1) { if (values[i] >= threshold) last = i; out[i] = last < 0 ? i + 1 : i - last; }
    return out;
  }
  function streak(values, threshold) {
    const out = new Array(values.length).fill(0); let run = 0;
    for (let i = 0; i < values.length; i += 1) { const up = values[i] >= threshold; run = up ? (run > 0 ? run + 1 : 1) : (run < 0 ? run - 1 : -1); out[i] = run; }
    return out;
  }
  function regimeSeries(values, bars, window) {
    return bars.map(bar => { const end = bar.end + 1; if (end < 10) return null; return C.regime(values.slice(Math.max(0, end - window), end), values.slice(0, end)).score; });
  }

  /* ---------- Strategy tester: flat-bet cash-out ---------- */
  function flatBet(values, target) {
    const T = Math.max(1.01, Number(target) || 2); let equity = 0, peak = 0, trough = 0, maxDD = 0, wins = 0, losingRun = 0, worstRun = 0;
    const curve = [0];
    values.forEach(value => {
      const win = value >= T; equity += win ? T - 1 : -1; curve.push(equity);
      if (win) { wins += 1; losingRun = 0; } else { losingRun += 1; worstRun = Math.max(worstRun, losingRun); }
      peak = Math.max(peak, equity); trough = Math.min(trough, equity); maxDD = Math.max(maxDD, peak - equity);
    });
    const n = values.length, grossProfit = wins * (T - 1), grossLoss = n - wins;
    return { target: T, trades: n, wins, losses: n - wins, winRate: n ? wins / n : 0, breakeven: 1 / T, net: equity, grossProfit, grossLoss, profitFactor: grossLoss ? grossProfit / grossLoss : null, maxDrawdown: maxDD, avgTrade: n ? equity / n : 0, worstLosingRun: worstRun, curve, edge: n ? wins / n - 1 / T : 0 };
  }
  function targetSweep(values, targets) { return targets.map(target => flatBet(values, target)); }

  /* ---------- Alerts ---------- */
  const ALERT_TYPES = {
    gte: { label: 'Multiplier ≥', unit: 'x', describe: v => `Round reaches ≥ ${trimNum(v)}x` },
    lt: { label: 'Multiplier <', unit: 'x', describe: v => `Round crashes below ${trimNum(v)}x` },
    pinkGap: { label: 'Rounds since pink ≥', unit: 'rounds', describe: v => `${v}+ rounds without a pink (≥10x)` },
    blueStreak: { label: 'Blue streak ≥', unit: 'rounds', describe: v => `${v}+ blue rounds (<2x) in a row` }
  };
  function alertTriggered(alert, values) {
    if (!values.length) return false;
    const last = values[values.length - 1], v = Number(alert.value);
    if (alert.type === 'gte') return last >= v;
    if (alert.type === 'lt') return last < v;
    if (alert.type === 'pinkGap') return roundsSince(values, 10).at(-1) === v;
    if (alert.type === 'blueStreak') return streak(values, 2).at(-1) === -v;
    return false;
  }

  const api = { SYMBOLS, INTERVALS, symbolInfo, tickerOf, trimNum, pricePath, buildBars, heikinAshi, sma, ema, rollingStd, bollinger, rollingMedian, rsi, macd, sampleAtBars, hitRate, roundsSince, streak, regimeSeries, flatBet, targetSweep, ALERT_TYPES, alertTriggered };
  root.AviatorSeries = api;
  if (typeof module !== 'undefined') module.exports = api;
}(typeof window !== 'undefined' ? window : globalThis));
