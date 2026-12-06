/* Edge check: hypothesis tests that ask whether recorded rounds deviate from
   fair, independent rounds with the published return-to-player. Pure functions. */
(function (root) {
  'use strict';
  const C = root.AviatorCore || (typeof require !== 'undefined' ? require('./core.js') : null);

  /* ---------- distributions ---------- */
  function erf(x) {
    const s = Math.sign(x), a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
    return s * y;
  }
  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
  function twoSidedP(z) { return Number.isFinite(z) ? Math.min(1, 2 * (1 - normCdf(Math.abs(z)))) : 1; }
  function lnGamma(x) {
    const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp); let ser = 1.000000000190015;
    g.forEach(c => { y += 1; ser += c / y; });
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  /* Regularized upper incomplete gamma Q(a, x). */
  function gammaQ(a, x) {
    if (x <= 0) return 1;
    if (x < a + 1) { let sum = 1 / a, del = sum, ap = a; for (let n = 0; n < 200; n += 1) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; } return 1 - sum * Math.exp(-x + a * Math.log(x) - lnGamma(a)); }
    let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
    for (let i = 1; i < 200; i += 1) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
    return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
  }
  function chiSquareP(x, df) { return df > 0 ? Math.min(1, Math.max(0, gammaQ(df / 2, x / 2))) : 1; }
  function wilson(p, n) { if (!n) return [0, 1]; const z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - m), Math.min(1, c + m)]; }
  function twoProportion(k1, n1, k2, n2) {
    if (!n1 || !n2) return { z: 0, p: 1 };
    const p = (k1 + k2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
    const z = se ? (k1 / n1 - k2 / n2) / se : 0; return { z, p: twoSidedP(z) };
  }

  /* ---------- tests ---------- */
  const RTP_THRESHOLDS = [1.01, 1.5, 2, 3, 5, 10, 20, 50, 100];
  function rtpFit(values, rtp, thresholds) {
    const r = rtp || 0.97, n = values.length;
    return (thresholds || RTP_THRESHOLDS).map(t => {
      const k = values.filter(v => v >= t).length, expected = Math.min(1, r / t), observed = n ? k / n : 0;
      const sd = Math.sqrt(n * expected * (1 - expected)), z = sd ? (k - n * expected) / sd : 0;
      return { threshold: t, n, hits: k, observed, expected, interval: wilson(observed, n), z, p: twoSidedP(z) };
    });
  }
  function rtpChiSquare(values, rtp) {
    const r = rtp || 0.97, edges = [1, 1.01, 1.5, 2, 3, 5, 10, 20, Infinity], n = values.length;
    const tail = t => (t <= 1 ? 1 : t === Infinity ? 0 : Math.min(1, r / t));
    let chi = 0, used = 0;
    for (let i = 0; i < edges.length - 1; i += 1) {
      const e = n * (tail(edges[i]) - tail(edges[i + 1])), o = values.filter(v => v >= edges[i] && v < edges[i + 1]).length;
      if (e > 0) { chi += (o - e) ** 2 / e; used += 1; }
    }
    return { chi, df: used - 1, p: chiSquareP(chi, used - 1) };
  }
  function runsTest(values, threshold) {
    const bits = values.map(v => v >= threshold), n = bits.length, n1 = bits.filter(Boolean).length, n2 = n - n1;
    if (n < 20 || !n1 || !n2) return { runs: 0, expected: 0, z: 0, p: 1, available: false };
    let runs = 1; for (let i = 1; i < n; i += 1) if (bits[i] !== bits[i - 1]) runs += 1;
    const mu = 2 * n1 * n2 / n + 1, variance = 2 * n1 * n2 * (2 * n1 * n2 - n) / (n * n * (n - 1)), z = (runs - mu) / Math.sqrt(variance);
    return { runs, expected: mu, z, p: twoSidedP(z), available: true };
  }
  function lag1(values) {
    const x = values.map(v => Math.log(Math.min(1000, v))), n = x.length; if (n < 20) return { r: 0, z: 0, p: 1, available: false };
    const m = C.average(x); let num = 0, den = 0;
    for (let i = 0; i < n; i += 1) { den += (x[i] - m) ** 2; if (i) num += (x[i] - m) * (x[i - 1] - m); }
    const r = den ? num / den : 0, z = r * Math.sqrt(n); return { r, z, p: twoSidedP(z), available: true };
  }
  function transitionIndependence(values) {
    const m = C.transitionMatrix(values), keys = C.CATEGORIES.map(c => c.key);
    const rows = keys.filter(a => keys.some(b => m.counts[a][b])), cols = keys.filter(b => keys.some(a => m.counts[a][b]));
    const rowT = rows.map(a => cols.reduce((s, b) => s + m.counts[a][b], 0)), colT = cols.map(b => rows.reduce((s, a) => s + m.counts[a][b], 0)), tot = rowT.reduce((a, b) => a + b, 0);
    if (tot < 30 || rows.length < 2 || cols.length < 2) return { chi: 0, df: 0, p: 1, available: false };
    let chi = 0; rows.forEach((a, i) => cols.forEach((b, j) => { const e = rowT[i] * colT[j] / tot; if (e > 0) chi += (m.counts[a][b] - e) ** 2 / e; }));
    const df = (rows.length - 1) * (cols.length - 1); return { chi, df, p: chiSquareP(chi, df), available: true };
  }
  /* Does P(next >= threshold) change after a run of `length`+ rounds below it? (gambler's fallacy check) */
  function afterStreak(values, length, threshold) {
    let k1 = 0, n1 = 0, k2 = 0, n2 = 0, run = 0;
    for (let i = 0; i < values.length - 1; i += 1) {
      run = values[i] < threshold ? run + 1 : 0; const hit = values[i + 1] >= threshold ? 1 : 0;
      if (run >= length) { n1 += 1; k1 += hit; } else { n2 += 1; k2 += hit; }
    }
    const t = twoProportion(k1, n1, k2, n2);
    return { after: n1 ? k1 / n1 : null, nAfter: n1, otherwise: n2 ? k2 / n2 : null, nOtherwise: n2, z: t.z, p: t.p, available: n1 >= 10 && n2 >= 10 };
  }
  /* Is a pink more likely once the gap since the last pink is long ("due")? */
  function afterGap(values, threshold) {
    const since = []; let last = -1;
    values.forEach((v, i) => { since.push(last < 0 ? null : i - last); if (v >= threshold) last = i; });
    const gaps = since.filter(g => g !== null); if (gaps.length < 30) return { available: false, p: 1, z: 0 };
    const cut = C.median(gaps); let k1 = 0, n1 = 0, k2 = 0, n2 = 0;
    for (let i = 0; i < values.length; i += 1) { if (since[i] === null) continue; const hit = values[i] >= threshold ? 1 : 0; if (since[i] > cut) { n1 += 1; k1 += hit; } else { n2 += 1; k2 += hit; } }
    const t = twoProportion(k1, n1, k2, n2);
    return { cut, after: n1 ? k1 / n1 : null, nAfter: n1, otherwise: n2 ? k2 / n2 : null, nOtherwise: n2, z: t.z, p: t.p, available: n1 >= 10 && n2 >= 10 };
  }

  /* ---------- scorecard: replay the app's own next-category call ---------- */
  function scorecard(values, window) {
    const w = window || 50, start = Math.max(w, 30); let app = 0, base = 0, n = 0, appOnly = 0, baseOnly = 0;
    const counts = { blue: 0, purple: 0, pink: 0 }; for (let i = 0; i < Math.min(start, values.length); i += 1) counts[C.categoryOf(values[i]).key] += 1;
    for (let i = start; i < values.length; i += 1) {
      const slice = values.slice(i - w, i), m = C.transitionMatrix(slice), last = C.categoryOf(values[i - 1]).key;
      const row = m.probabilities[last].blue === null ? C.frequency(slice).shares : m.probabilities[last];
      const appPick = Object.entries(row).sort((a, b) => (b[1] || 0) - (a[1] || 0))[0][0];
      const basePick = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
      const actual = C.categoryOf(values[i]).key, a = appPick === actual, b = basePick === actual;
      app += a; base += b; n += 1; if (a && !b) appOnly += 1; if (b && !a) baseOnly += 1;
      counts[actual] += 1;
    }
    const disc = appOnly + baseOnly, z = disc ? (appOnly - baseOnly) / Math.sqrt(disc) : 0;
    return { n, appAccuracy: n ? app / n : 0, baseAccuracy: n ? base / n : 0, appOnly, baseOnly, z, p: twoSidedP(z), available: n >= 50 };
  }

  /* ---------- verdict ---------- */
  function edgeReport(values, options) {
    const opts = options || {}, rtp = opts.rtp || 0.97, n = values.length;
    const fit = rtpChiSquare(values, rtp), trans = transitionIndependence(values), runs = runsTest(values, 2), ac = lag1(values);
    const streak = afterStreak(values, 3, 2), gap = afterGap(values, 10), score = scorecard(values, opts.window || 50);
    const tests = [
      { id: 'rtp', name: 'Distribution matches 97% RTP', question: 'Do multipliers land at the rates a fair 97% game produces?', stat: `χ² ${fit.chi.toFixed(2)}, df ${fit.df}`, p: fit.p, available: n >= 100 },
      { id: 'transition', name: 'Colour follows colour', question: 'Does the next colour depend on the current colour?', stat: trans.available ? `χ² ${trans.chi.toFixed(2)}, df ${trans.df}` : '—', p: trans.p, available: trans.available },
      { id: 'runs', name: 'Runs of ≥2x vs <2x', question: 'Are hits and misses more clustered or more alternating than chance?', stat: runs.available ? `${runs.runs} runs vs ${runs.expected.toFixed(1)} expected (z ${runs.z.toFixed(2)})` : '—', p: runs.p, available: runs.available },
      { id: 'lag1', name: 'Size follows size', question: 'Is a big round followed by another big (or small) one?', stat: ac.available ? `r = ${ac.r.toFixed(3)}` : '—', p: ac.p, available: ac.available },
      { id: 'streak', name: 'After 3+ blues in a row', question: 'Is ≥2x more likely after a blue streak (“it’s due”)?', stat: streak.available ? `${(streak.after * 100).toFixed(1)}% (n ${streak.nAfter}) vs ${(streak.otherwise * 100).toFixed(1)}% (n ${streak.nOtherwise})` : '—', p: streak.p, available: streak.available },
      { id: 'gap', name: 'Long gap since pink', question: 'Is a pink more likely once it has been absent for a long time?', stat: gap.available ? `${(gap.after * 100).toFixed(1)}% after >${gap.cut} rounds vs ${(gap.otherwise * 100).toFixed(1)}%` : '—', p: gap.p, available: gap.available },
      { id: 'score', name: 'App’s next-colour call', question: 'Does the app’s transition-based call beat “always the most common colour”?', stat: score.available ? `${(score.appAccuracy * 100).toFixed(1)}% vs ${(score.baseAccuracy * 100).toFixed(1)}% (n ${score.n})` : '—', p: score.p, available: score.available }
    ];
    const live = tests.filter(t => t.available), alpha = 0.05 / Math.max(1, live.length);
    live.forEach(t => { t.flag = t.p < alpha; t.weak = !t.flag && t.p < 0.05; });
    let verdict, level;
    if (n < 200) { verdict = `Not enough data yet: ${n} rounds recorded. These tests need at least 200 rounds, ideally 1,000+, to say anything reliable.`; level = 'insufficient'; }
    else if (live.some(t => t.flag && t.id !== 'score') || (score.available && score.appAccuracy > score.baseAccuracy && tests.find(t => t.id === 'score').flag)) {
      verdict = `Possible deviation in ${live.filter(t => t.flag).map(t => t.name.toLowerCase()).join(', ')}. With ${live.length} tests run, one in ~20 is expected to look unusual by chance, so this is a lead, not an edge: confirm it on new rounds collected after today before trusting it, and check whether it would beat the house edge at all.`;
      level = 'deviation';
    } else {
      verdict = `No exploitable pattern found in ${n.toLocaleString()} rounds. The results are consistent with fair, independent rounds at ~97% RTP: past rounds do not help predict the next one, and every flat cash-out loses about ${((1 - rtp) * 100).toFixed(0)}% per bet over time.`;
      level = 'fair';
    }
    return { n, alpha, tests, fit: rtpFit(values, rtp), scorecard: score, verdict, level };
  }

  const api = { normCdf, twoSidedP, chiSquareP, wilson, twoProportion, rtpFit, rtpChiSquare, runsTest, lag1, transitionIndependence, afterStreak, afterGap, scorecard, edgeReport, RTP_THRESHOLDS };
  root.AviatorEdge = api;
  if (typeof module !== 'undefined') module.exports = api;
}(typeof window !== 'undefined' ? window : globalThis));
