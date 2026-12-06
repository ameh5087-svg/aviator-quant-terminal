/* Aviator Quant Terminal — charting workspace. Local records, transparent calculations, no external collection. */
(function () {
  'use strict';
  const C = window.AviatorCore, P = window.AviatorProtocol, S = window.AviatorSeries, E = window.AviatorEdge;
  const $ = id => document.getElementById(id);
  const storageKey = 'aviator-quant-terminal-records-v1', settingsKey = 'aviator-tv-settings-v1', drawingsKey = 'aviator-tv-drawings-v1', alertsKey = 'aviator-tv-alerts-v1';
  const sample = '1.08 1.62 2.44 1.15 3.72 1.34 1.91 12.40 1.20 2.81 1.46 5.12 1.08 1.76 2.16 1.29 1.55 8.43 1.12 2.60 1.84 1.04 4.12 1.66 21.30 1.23 2.14 1.51 6.33 1.09 1.42 3.18 1.77 1.28 14.80 2.66 1.18 1.90 4.51 1.36 2.20 1.72 1.09 7.18 2.94 1.60 1.24 1.45 18.20 2.43 1.71 3.83 1.11 1.56 2.75 1.29 5.92 1.88 1.07 1.63 9.64 2.12 1.49 1.23 35.60 1.78 4.35 1.38 2.91 1.14 1.58 6.64 2.30 1.22 1.83 3.55 1.45 1.10 10.12 2.73 1.67 4.86 1.25 1.91 2.49 1.31 1.52 7.73 1.18 2.06 1.70 1.09 15.42 3.14 1.42 1.79 5.22 2.31 1.27 1.64 8.92 1.16 2.88 1.48 1.81 12.65 3.48 1.19 1.57 4.24 2.09 1.34 1.73 6.18 1.05 2.57 1.43 1.96 22.16 3.20 1.28 1.66 5.70';

  /* ---------------- persistent state ---------------- */
  function readJSON(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; } catch (_) { return fallback; } }
  function loadRecords() { const parsed = readJSON(storageKey, []); return Array.isArray(parsed) ? parsed.filter(row => row && Number.isFinite(row.value) && row.value >= 1) : []; }
  const DEFAULT_INDICATORS = [
    { uid: 'zones', type: 'zones', params: {} }, { uid: 'vol', type: 'volume', params: {} }, { uid: 'marks', type: 'pinkMarks', params: { threshold: 10 } },
    { uid: 'ema1', type: 'ema', params: { length: 20 } }, { uid: 'hit1', type: 'hitRate', params: { threshold: 2, length: 20 } }, { uid: 'gap1', type: 'pinkGap', params: { threshold: 10 } }
  ];
  const settings = Object.assign({ symbol: 'MULT', target: 2, interval: 1, chartType: 'candles', log: true, theme: 'dark', colorMode: 'category', bottomHeight: 290, bottomCollapsed: false, rightPanel: 'watchlist', tab: 'tape', indicators: DEFAULT_INDICATORS }, readJSON(settingsKey, {}));
  function saveSettings() { localStorage.setItem(settingsKey, JSON.stringify(settings)); }
  const drawingsStore = readJSON(drawingsKey, {});
  let alerts = readJSON(alertsKey, []);
  const state = { records: loadRecords(), latest: null, replay: { active: false, cut: 0, timer: null }, legendSlots: [], hoverIndex: null, chartBars: [], alertLog: [], unseenAlerts: 0, wfCache: {},
    stream: null, worker: null, region: null, lastScreenSequence: [], initializedCapture: false, newResultSide: 'left', monitoring: false, monitorTimer: null, monitorBusy: false, drawingRegion: false, draftRegion: null, pendingOCR: [] };

  function loadCaptureState() {
    const saved = readJSON('aviator-quant-screen-capture-v1', {}) || {};
    return { region: saved.region || null, lastScreenSequence: Array.isArray(saved.lastScreenSequence) ? saved.lastScreenSequence.filter(item => Number.isFinite(item.value)) : [], initializedCapture: Boolean(saved.initializedCapture), newResultSide: saved.newResultSide === 'right' ? 'right' : 'left' };
  }
  const captureMemory = loadCaptureState();
  Object.assign(state, { region: captureMemory.region, lastScreenSequence: captureMemory.lastScreenSequence, initializedCapture: captureMemory.initializedCapture, newResultSide: captureMemory.newResultSide });
  const discardIncompleteReadingBaseline = state.initializedCapture && state.lastScreenSequence.length < 5;
  if (discardIncompleteReadingBaseline) { state.lastScreenSequence = []; state.initializedCapture = false; }
  function saveCaptureState() { localStorage.setItem('aviator-quant-screen-capture-v1', JSON.stringify({ region: state.region, lastScreenSequence: state.lastScreenSequence, initializedCapture: state.initializedCapture, newResultSide: state.newResultSide })); }
  if (discardIncompleteReadingBaseline) saveCaptureState();
  function save() { localStorage.setItem(storageKey, JSON.stringify(state.records)); }

  /* ---------------- helpers ---------------- */
  function activeRecords() { return state.replay.active ? state.records.slice(0, state.replay.cut) : state.records; }
  function values() { return activeRecords().map(row => row.value); }
  function number(id, fallback) { const value = Number($(id).value); return Number.isFinite(value) ? value : fallback; }
  function esc(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
  function record(value, source, confidence) { return { id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, value, timestamp: new Date().toISOString(), source: source || 'manual', confidence: source === 'manual' ? 1 : Number.isFinite(confidence) ? confidence / 100 : null, valid: true }; }
  function catKey(value) { return C.categoryOf(value).key; }
  function fmtMult(v) { return v >= 1000 ? `${v.toFixed(0)}x` : `${v.toFixed(2)}x`; }
  function formatterFor(sym) {
    if (sym === 'MULT') return fmtMult;
    if (sym === 'EQ') return v => `${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}u`;
    if (sym === 'HEAT') return v => v.toFixed(1);
    return v => v.toFixed(2);
  }
  function signed(v, f) { return `${v >= 0 ? '+' : '−'}${f(Math.abs(v))}`; }
  function ticker() { return S.tickerOf(settings.symbol, settings.target); }
  function intervalLabel(n) { return `${n}R`; }
  function svgIcon(id) { return `<svg><use href="#${id}"/></svg>`; }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function toast(title, text, kind) {
    const el = document.createElement('div'); el.className = `toast ${kind || ''}`; el.innerHTML = `<b>${esc(title)}</b>${esc(text || '')}`;
    $('toasts').appendChild(el); setTimeout(() => el.remove(), kind === 'alert' ? 8000 : 3500);
  }
  function beep() { try { const ctx = new (window.AudioContext || window.webkitAudioContext)(), o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.18); } catch (_) { /* audio unavailable */ } }

  /* ---------------- indicator registry ---------------- */
  const IND = {
    sma: { name: 'Moving Average', group: 'Trend', overlay: true, defaults: { length: 20 }, color: '#2962ff', desc: 'Simple average of bar closes.' },
    ema: { name: 'Exponential MA', group: 'Trend', overlay: true, defaults: { length: 20 }, color: '#ff9800', desc: 'Exponentially weighted average of closes.' },
    bb: { name: 'Bollinger Bands', group: 'Volatility', overlay: true, defaults: { length: 20, mult: 2 }, color: '#2196f3', desc: 'Mean ± k standard deviations of closes.' },
    median: { name: 'Rolling Median', group: 'Trend', overlay: true, defaults: { length: 20 }, color: '#e91e63', desc: 'Median close — robust to huge pink outliers.' },
    pinkMarks: { name: 'High Multiplier Markers', group: 'Aviator', overlay: true, defaults: { threshold: 10 }, desc: 'Flags bars containing a round at or above the threshold.' },
    zones: { name: 'Category Zones', group: 'Aviator', overlay: true, defaults: {}, desc: 'Shades blue (<2x), purple (2–10x) and pink (≥10x) price bands. AVTR:MULT only.' },
    volume: { name: 'Hits Volume', group: 'Aviator', overlay: true, defaults: {}, desc: 'Purple + pink rounds per bar, stacked at the bottom of the chart.' },
    rsi: { name: 'Relative Strength Index', group: 'Oscillators', defaults: { length: 14 }, color: '#7e57c2', desc: 'Momentum of closes, 0–100.' },
    macd: { name: 'MACD', group: 'Oscillators', defaults: { fast: 12, slow: 26, signal: 9 }, color: '#2962ff', desc: 'Difference of fast and slow EMAs, with signal line.' },
    hitRate: { name: 'Hit Rate %', group: 'Aviator', defaults: { threshold: 2, length: 20 }, color: '#26a69a', desc: 'Share of the last N rounds reaching the threshold, vs the 97% RTP reference (97 / threshold).' },
    pinkGap: { name: 'Rounds Since Pink', group: 'Aviator', defaults: { threshold: 10 }, color: '#ff5fa2', desc: 'Rounds since the last result at or above the threshold, with the observed median gap.' },
    streak: { name: 'Streak', group: 'Aviator', defaults: { threshold: 2 }, desc: 'Current run: positive = consecutive rounds ≥ threshold, negative = consecutive rounds below.' },
    regime: { name: 'Regime Score', group: 'Aviator', defaults: { window: 50 }, color: '#f7b955', desc: 'Rolling transparent regime score (0–100) from the statistics model.' },
    mix: { name: 'Category Mix', group: 'Aviator', defaults: {}, desc: 'Blue / purple / pink share inside each bar, stacked to 100%.' }
  };
  const PARAM_LABELS = { length: 'Length', mult: 'StdDev multiplier', threshold: 'Threshold (x)', fast: 'Fast length', slow: 'Slow length', signal: 'Signal length', window: 'Window (rounds)' };
  function indTitle(ind) { const p = ind.params || {}; const vals = Object.values(p).map(v => S.trimNum(v)); return `${IND[ind.type].name}${vals.length ? ' ' + vals.join(' ') : ''}`; }

  function computeIndicators(bars, vals, sym, fmt) {
    const closes = bars.map(b => b.c), overlays = [], panes = [], legends = [], ink = n => cssVar(`--${n}`) || n;
    let volume = null, zones = null;
    const numFmt = v => v === null || v === undefined || !Number.isFinite(v) ? '∅' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
    settings.indicators.forEach(ind => {
      const def = IND[ind.type]; if (!def) return; const p = Object.assign({}, def.defaults, ind.params), color = ind.color || def.color, hidden = !!ind.hidden;
      const L = (title, paneId, fn) => legends.push({ uid: ind.uid, paneId, title, fn, hidden });
      if (ind.type === 'sma' || ind.type === 'ema' || ind.type === 'median') {
        const v = ind.type === 'sma' ? S.sma(closes, p.length) : ind.type === 'ema' ? S.ema(closes, p.length) : S.rollingMedian(closes, p.length);
        overlays.push({ id: ind.uid, kind: 'line', values: v, color, hidden }); L(`${ind.type === 'sma' ? 'MA' : ind.type === 'ema' ? 'EMA' : 'Median'} ${p.length}`, 'main', i => [{ t: v[i] === null || v[i] === undefined ? '∅' : fmt(v[i]), c: color }]);
      } else if (ind.type === 'bb') {
        const b = S.bollinger(closes, p.length, p.mult); overlays.push({ id: ind.uid, kind: 'band', upper: b.upper, lower: b.lower, mid: b.mid, color, midColor: '#ff6d00', hidden });
        L(`BB ${p.length} ${p.mult}`, 'main', i => [b.mid[i], b.upper[i], b.lower[i]].map((x, k) => ({ t: x === null || x === undefined ? '∅' : fmt(x), c: k ? color : '#ff6d00' })));
      } else if (ind.type === 'pinkMarks') {
        const items = []; bars.forEach((bar, i) => { if (bar.maxMult >= p.threshold) items.push({ i, text: fmtMult(bar.maxMult).replace(/\.\d+x$/, 'x').replace(/^(\d+)x$/, '$1x'), color: bar.maxMult >= 10 ? 'pink' : 'purple' }); });
        overlays.push({ id: ind.uid, kind: 'markers', items, hidden, noScale: true }); L(`Markers ≥${S.trimNum(p.threshold)}x`, 'main', i => [{ t: bars[i] && bars[i].maxMult >= p.threshold ? `max ${fmtMult(bars[i].maxMult)}` : `${items.length} in history`, c: ink('pink') }]);
      } else if (ind.type === 'zones') {
        if (sym !== 'MULT') return; if (!hidden) zones = [{ from: 1, to: 2, color: 'blue' }, { from: 2, to: 10, color: 'purple' }, { from: 10, to: Infinity, color: 'pink' }];
        L('Category zones', 'main', () => [{ t: '1–2x', c: ink('blue') }, { t: '2–10x', c: ink('purple') }, { t: '10x+', c: ink('pink') }]);
      } else if (ind.type === 'volume') {
        if (!hidden) volume = bars.map(b => [{ v: b.counts.purple, color: 'purple' }, { v: b.counts.pink, color: 'pink' }]);
        L('Hits vol', 'main', i => bars[i] ? [{ t: `${bars[i].counts.purple + bars[i].counts.pink}/${bars[i].n}`, c: ink('text') }, { t: `P ${bars[i].counts.purple}`, c: ink('purple') }, { t: `K ${bars[i].counts.pink}`, c: ink('pink') }] : []);
      } else if (ind.type === 'rsi') {
        const v = S.rsi(closes, p.length); panes.push({ id: ind.uid, series: [{ kind: 'line', values: v, color }], levels: [{ v: 70 }, { v: 30 }], range: [0, 100], fillBetween: [30, 70], hidden });
        L(`RSI ${p.length}`, ind.uid, i => [{ t: numFmt(v[i]), c: color }]);
      } else if (ind.type === 'macd') {
        const m = S.macd(closes, p.fast, p.slow, p.signal); panes.push({ id: ind.uid, series: [{ kind: 'hist', values: m.hist, colorOf: v => v >= 0 ? 'up' : 'down', alpha: 0.6 }, { kind: 'line', values: m.macd, color: '#2962ff' }, { kind: 'line', values: m.signal, color: '#ff6d00' }], levels: [{ v: 0 }], hidden });
        L(`MACD ${p.fast} ${p.slow} ${p.signal}`, ind.uid, i => [{ t: numFmt(m.hist[i]), c: ink('muted') }, { t: numFmt(m.macd[i]), c: '#2962ff' }, { t: numFmt(m.signal[i]), c: '#ff6d00' }]);
      } else if (ind.type === 'hitRate') {
        const v = S.sampleAtBars(S.hitRate(vals, p.threshold, p.length), bars), ref = Math.min(100, 97 / p.threshold);
        panes.push({ id: ind.uid, series: [{ kind: 'line', values: v, color }], levels: [{ v: ref, color: 'accent' }], format: x => `${x.toFixed(0)}%`, hidden });
        L(`Hit rate ≥${S.trimNum(p.threshold)}x · ${p.length}`, ind.uid, i => [{ t: v[i] === null || v[i] === undefined ? '∅' : `${v[i].toFixed(1)}%`, c: color }, { t: `ref ${ref.toFixed(1)}%`, c: ink('muted') }]);
      } else if (ind.type === 'pinkGap') {
        const v = S.sampleAtBars(S.roundsSince(vals, p.threshold), bars), gaps = []; let last = -1; vals.forEach((x, i) => { if (x >= p.threshold) { if (last >= 0) gaps.push(i - last); last = i; } }); const med = gaps.length ? C.median(gaps) : null;
        panes.push({ id: ind.uid, series: [{ kind: 'hist', values: v, color: 'pink', alpha: 0.55 }], levels: med ? [{ v: med, color: 'pink' }] : [], format: x => x.toFixed(0), hidden });
        L(`Rounds since ≥${S.trimNum(p.threshold)}x`, ind.uid, i => [{ t: v[i] === null || v[i] === undefined ? '∅' : String(v[i]), c: ink('pink') }, { t: med ? `median gap ${med}` : 'no gaps yet', c: ink('muted') }]);
      } else if (ind.type === 'streak') {
        const v = S.sampleAtBars(S.streak(vals, p.threshold), bars);
        panes.push({ id: ind.uid, series: [{ kind: 'hist', values: v, colorOf: x => x > 0 ? 'purple' : 'blue', alpha: 0.7 }], levels: [{ v: 0 }], format: x => x.toFixed(0), hidden });
        L(`Streak ${S.trimNum(p.threshold)}x`, ind.uid, i => [{ t: v[i] === null || v[i] === undefined ? '∅' : `${v[i] > 0 ? '+' : ''}${v[i]}`, c: v[i] > 0 ? ink('purple') : ink('blue') }]);
      } else if (ind.type === 'regime') {
        const v = S.regimeSeries(vals, bars, p.window); panes.push({ id: ind.uid, series: [{ kind: 'line', values: v, color }], levels: [{ v: 70, color: 'pink' }, { v: 40, color: 'purple' }], range: [0, 100], hidden });
        L(`Regime ${p.window}`, ind.uid, i => [{ t: numFmt(v[i]), c: color }]);
      } else if (ind.type === 'mix') {
        const v = bars.map(b => [{ v: b.counts.blue / b.n * 100, color: 'blue' }, { v: b.counts.purple / b.n * 100, color: 'purple' }, { v: b.counts.pink / b.n * 100, color: 'pink' }]);
        panes.push({ id: ind.uid, series: [{ kind: 'stack', values: v }], range: [0, 100], format: x => `${x.toFixed(0)}%`, hidden });
        L('Category mix', ind.uid, i => v[i] ? v[i].map(part => ({ t: `${part.v.toFixed(0)}%`, c: ink(part.color) })) : []);
      }
    });
    return { overlays, panes, legends, volume, zones };
  }

  /* ---------------- chart ---------------- */
  const engine = new window.ChartEngine($('chart'), {
    theme: settings.theme,
    callbacks: {
      buildLegends: buildLegends,
      legendValues: updateLegendValues,
      onDrawingsChange: list => { drawingsStore[ticker()] = list; localStorage.setItem(drawingsKey, JSON.stringify(drawingsStore)); renderObjectTree(); },
      onToolDone: () => selectTool('cursor'),
      onReplayPick: bar => { startReplayAt(bar.end + 1); },
      onAutoScale: on => $('autoButton').classList.toggle('active', on),
      promptText: initial => window.prompt('Text', initial || ''),
      onEditText: dr => { const t = window.prompt('Edit text', dr.text || ''); if (t !== null) { dr.text = t; engine._drawingsChanged(); engine.render(); } },
      onSelect: () => {}
    }
  });

  function buildLegends(layer, panes) {
    state.legendSlots = [];
    const legendsBy = {}; (state.chartLegends || []).forEach(l => { (legendsBy[l.paneId] = legendsBy[l.paneId] || []).push(l); });
    panes.forEach(pane => {
      const box = document.createElement('div'); box.className = 'legend'; box.style.top = `${pane.top + 4}px`; layer.appendChild(box);
      if (pane.main) {
        const row = document.createElement('div'); row.className = 'legend-row main';
        row.innerHTML = `<span class="lg-title">${esc(ticker())} · ${esc(intervalLabel(settings.interval))} · Aviator ${state.replay.active ? '<b class="down">REPLAY</b>' : '<span class="dot-live" title="Live local data"></span>'}</span><span class="lg-vals"></span>`;
        box.appendChild(row);
        const vals = row.querySelector('.lg-vals');
        state.legendSlots.push({ el: vals, fn: i => mainLegend(i) });
      }
      (legendsBy[pane.main ? 'main' : pane.id] || []).forEach(l => {
        const row = document.createElement('div'); row.className = `legend-row${l.hidden ? ' hidden-ind' : ''}`;
        row.innerHTML = `<span class="lg-title">${esc(l.title)}</span><span class="lg-vals"></span><span class="lg-actions"><button data-act="eye" title="Hide / show">${svgIcon('i-eye')}</button><button data-act="gear" title="Settings">${svgIcon('i-gear')}</button><button data-act="remove" title="Remove">${svgIcon('i-close')}</button></span>`;
        row.querySelectorAll('button').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); indicatorAction(l.uid, b.dataset.act); }));
        box.appendChild(row); state.legendSlots.push({ el: row.querySelector('.lg-vals'), fn: l.fn });
      });
    });
  }
  function mainLegend(i) {
    const bars = engine.displayBars(), bar = bars[i]; if (!bar) return [];
    const fmt = formatterFor(settings.symbol), prev = bars[i - 1], ch = prev ? bar.c - prev.c : 0, pct = prev && prev.c ? ch / Math.abs(prev.c) * 100 : 0;
    const col = bar.c >= bar.o ? cssVar('--up') : cssVar('--down');
    return [{ k: 'O', t: fmt(bar.o), c: col }, { k: 'H', t: fmt(bar.h), c: col }, { k: 'L', t: fmt(bar.l), c: col }, { k: 'C', t: fmt(bar.c), c: col }, { t: `${signed(ch, fmt)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, c: ch >= 0 ? cssVar('--up') : cssVar('--down') }];
  }
  function updateLegendValues(i) {
    state.hoverIndex = i;
    state.legendSlots.forEach(slot => { const items = slot.fn(i) || []; const html = items.map(it => `<span style="color:${it.c}">${it.k ? `<i>${it.k}</i>` : ''}${esc(it.t)}</span>`).join(''); if (slot.el._html !== html) { slot.el.innerHTML = html; slot.el._html = html; } });
    if (settings.rightPanel === 'datawindow') renderDataWindow(i);
  }

  function renderChart() {
    const recs = activeRecords(), sym = settings.symbol, info = S.symbolInfo(sym), fmt = formatterFor(sym);
    const bars = S.buildBars(recs, sym, settings.interval, { target: settings.target }), vals = recs.map(r => r.value);
    const ind = computeIndicators(bars, vals, sym, fmt);
    state.chartBars = bars; state.chartLegends = ind.legends;
    engine.setData({ bars, ticker: ticker(), intervalLabel: intervalLabel(settings.interval), roundsPerBar: settings.interval, format: fmt, allowLog: info.allowLog, baseline: info.baseline, minTick: sym === 'MULT' ? 1 : undefined, colorMode: sym === 'MULT' ? settings.colorMode : 'direction', overlays: ind.overlays, panes: ind.panes.map(p => p.hidden ? Object.assign({}, p, { series: [] }) : p), volume: ind.volume, zones: ind.zones });
    engine.legendKey = '';
    const logOn = engine.setLog(settings.log && info.allowLog);
    $('logButton').classList.toggle('active', logOn); $('logButton').disabled = !info.allowLog;
    $('symbolLabel').textContent = ticker();
    document.title = `${ticker()} ${bars.length ? fmt(bars.at(-1).c) : ''} · Aviator Quant Terminal`;
  }

  function indicatorAction(uid, act) {
    const ind = settings.indicators.find(x => x.uid === uid); if (!ind) return;
    if (act === 'eye') ind.hidden = !ind.hidden;
    if (act === 'remove') settings.indicators = settings.indicators.filter(x => x.uid !== uid);
    if (act === 'gear') { openIndicatorSettings(ind); return; }
    saveSettings(); renderChart(); renderObjectTree();
  }
  function addIndicator(type) {
    const def = IND[type]; if (type === 'zones' || type === 'volume') { if (settings.indicators.some(x => x.type === type)) { toast(def.name, 'Already on the chart.'); return; } }
    settings.indicators.push({ uid: `${type}-${Date.now().toString(36)}`, type, params: Object.assign({}, def.defaults) });
    saveSettings(); renderChart(); renderObjectTree(); toast('Indicator added', def.name);
  }

  /* ---------------- toolbar ---------------- */
  const FAV_INTERVALS = [1, 5, 10, 20, 50];
  function renderToolbar() {
    $('intervalButtons').innerHTML = FAV_INTERVALS.map(n => `<button class="tb-btn${settings.interval === n ? ' active' : ''}" data-interval="${n}" type="button" title="${n} round${n > 1 ? 's' : ''} per candle">${n}R</button>`).join('') + (FAV_INTERVALS.includes(settings.interval) ? '' : `<button class="tb-btn active" data-interval="${settings.interval}" type="button">${settings.interval}R</button>`);
    $('intervalButtons').querySelectorAll('[data-interval]').forEach(b => b.addEventListener('click', () => setInterval_(Number(b.dataset.interval))));
    $('intervalMenu').innerHTML = `<div class="menu-title">Rounds per candle</div>${S.INTERVALS.map(n => `<button class="menu-item${settings.interval === n ? ' active' : ''}" data-interval="${n}" type="button">${n} round${n > 1 ? 's' : ''}</button>`).join('')}<div class="menu-sep"></div><div class="menu-item"><input id="customInterval" type="number" min="1" max="1000" placeholder="Custom…" style="width:100%" /></div>`;
    $('intervalMenu').querySelectorAll('[data-interval]').forEach(b => b.addEventListener('click', () => { setInterval_(Number(b.dataset.interval)); closeMenus(); }));
    $('customInterval').addEventListener('keydown', e => { if (e.key === 'Enter') { const n = Math.floor(Number(e.target.value)); if (n >= 1 && n <= 1000) { setInterval_(n); closeMenus(); } } });
    const types = [['candles', 'Candles'], ['hollow', 'Hollow candles'], ['bars', 'Bars'], ['heikin', 'Heikin Ashi'], ['line', 'Line'], ['area', 'Area'], ['baseline', 'Baseline']];
    $('chartTypeLabel').textContent = (types.find(t => t[0] === settings.chartType) || types[0])[1];
    $('chartTypeMenu').innerHTML = `<div class="menu-title">Bar style</div>${types.map(([k, l]) => `<button class="menu-item${settings.chartType === k ? ' active' : ''}" data-type="${k}" type="button">${l}</button>`).join('')}<div class="menu-sep"></div><div class="menu-title">Colour bars (AVTR:MULT)</div><button class="menu-item${settings.colorMode === 'category' ? ' active' : ''}" data-color="category" type="button">By category (blue / purple / pink)</button><button class="menu-item${settings.colorMode === 'direction' ? ' active' : ''}" data-color="direction" type="button">By direction (up / down)</button>`;
    $('chartTypeMenu').querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => { settings.chartType = b.dataset.type; engine.setChartType(settings.chartType); saveSettings(); renderToolbar(); closeMenus(); }));
    $('chartTypeMenu').querySelectorAll('[data-color]').forEach(b => b.addEventListener('click', () => { settings.colorMode = b.dataset.color; saveSettings(); renderToolbar(); renderChart(); closeMenus(); }));
    $('rangeButtons').innerHTML = [[50, '50R'], [100, '100R'], [250, '250R'], [500, '500R'], [1000, '1000R'], [Infinity, 'All']].map(([n, l]) => `<button data-range="${n}" type="button" title="Show the last ${l === 'All' ? 'all' : n} rounds">${l}</button>`).join('');
    $('rangeButtons').querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => engine.showLastRounds(Number(b.dataset.range))));
  }
  function setInterval_(n) { settings.interval = n; saveSettings(); renderToolbar(); renderChart(); renderFooter(); }
  function setSymbol(sym, target) {
    settings.symbol = sym; if (target) settings.target = Number(target); const info = S.symbolInfo(sym); settings.log = info.defaultLog;
    saveSettings(); engine.setDrawings(drawingsStore[ticker()] || []); renderChart(); renderWatchlist(); renderDetails(); renderObjectTree();
  }
  function closeMenus() { document.querySelectorAll('.menu').forEach(m => { m.hidden = true; }); }
  function toggleMenu(id) { const m = $(id), wasHidden = m.hidden; closeMenus(); m.hidden = !wasHidden; }

  function selectTool(tool) {
    document.querySelectorAll('.tool[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    engine.setTool(tool);
  }

  /* ---------------- modals ---------------- */
  function openModal(title, html, mount) { $('modalTitle').textContent = title; $('modalBody').innerHTML = html; $('modalRoot').hidden = false; if (mount) mount($('modalBody')); }
  function closeModal() { $('modalRoot').hidden = true; $('modalBody').innerHTML = ''; }

  function symbolChoices() {
    const list = [{ sym: 'MULT' }];
    [1.5, 2, 3, 5, 10].forEach(t => list.push({ sym: 'EQ', target: t }));
    list.push({ sym: 'HEAT' });
    [2, 5, 10].forEach(t => list.push({ sym: 'HITS', target: t }));
    return list;
  }
  function openSymbolSearch() {
    openModal('Symbol search', `<div class="modal-search">${svgIcon('i-search')}<input id="symSearch" placeholder="Search — e.g. EQ, HEAT, 2x" /></div><div class="modal-list" id="symList"></div><div class="modal-section">Custom target</div><div class="form-grid"><label>Cash-out target</label><div class="row" style="margin:0"><input id="symTarget" type="number" min="1.01" step="0.01" value="${settings.target}" style="width:100px" /><button class="btn" data-custom="EQ" type="button">Open EQ</button><button class="btn" data-custom="HITS" type="button">Open HITS</button></div></div>`, body => {
      const draw = q => {
        body.querySelector('#symList').innerHTML = symbolChoices().filter(c => !q || S.tickerOf(c.sym, c.target).toLowerCase().includes(q) || S.symbolInfo(c.sym).name.toLowerCase().includes(q)).map(c => {
          const info = S.symbolInfo(c.sym);
          return `<button data-sym="${c.sym}" data-target="${c.target || ''}" type="button"><span class="ml-title">${S.tickerOf(c.sym, c.target || 2)}</span><span class="ml-desc">${esc(info.name)}${c.target ? ` · cash-out ${S.trimNum(c.target)}x` : ''}<br/>${esc(info.description)}</span><span class="ml-tag">aviator</span></button>`;
        }).join('');
        body.querySelectorAll('[data-sym]').forEach(b => b.addEventListener('click', () => { setSymbol(b.dataset.sym, b.dataset.target || null); closeModal(); }));
      };
      draw(''); const input = body.querySelector('#symSearch'); input.focus(); input.addEventListener('input', () => draw(input.value.trim().toLowerCase()));
      body.querySelectorAll('[data-custom]').forEach(b => b.addEventListener('click', () => { const t = Number(body.querySelector('#symTarget').value); if (t >= 1.01) { setSymbol(b.dataset.custom, t); closeModal(); } }));
    });
  }
  function openIndicators() {
    openModal('Indicators', `<div class="modal-search">${svgIcon('i-search')}<input id="indSearch" placeholder="Search" /></div><div id="indList" class="modal-list"></div>`, body => {
      const draw = q => {
        const groups = {}; Object.entries(IND).forEach(([k, d]) => { if (q && !d.name.toLowerCase().includes(q) && !d.group.toLowerCase().includes(q)) return; (groups[d.group] = groups[d.group] || []).push([k, d]); });
        body.querySelector('#indList').innerHTML = Object.entries(groups).map(([g, items]) => `<div class="modal-section">${esc(g)}</div>${items.map(([k, d]) => `<button data-ind="${k}" type="button"><span class="ml-title">${esc(d.name)}</span><span class="ml-desc">${esc(d.desc)}</span><span class="ml-tag">${d.overlay ? 'overlay' : 'pane'}</span></button>`).join('')}`).join('');
        body.querySelectorAll('[data-ind]').forEach(b => b.addEventListener('click', () => addIndicator(b.dataset.ind)));
      };
      draw(''); const input = body.querySelector('#indSearch'); input.focus(); input.addEventListener('input', () => draw(input.value.trim().toLowerCase()));
    });
  }
  function openIndicatorSettings(ind) {
    const def = IND[ind.type], p = Object.assign({}, def.defaults, ind.params);
    const fields = Object.entries(p).map(([k, v]) => `<label>${esc(PARAM_LABELS[k] || k)}</label><input data-param="${k}" type="number" step="any" value="${v}" />`).join('');
    const colorField = def.color ? `<label>Colour</label><input id="indColor" type="color" value="${ind.color || def.color}" />` : '';
    openModal(`${def.name} — settings`, `<div class="form-grid">${fields}${colorField}${!fields && !colorField ? '<span class="muted">No inputs.</span>' : ''}</div><div class="modal-actions"><button class="btn" id="indDefaults" type="button">Defaults</button><button class="btn-primary" id="indOk" type="button">Ok</button></div>`, body => {
      body.querySelector('#indOk').addEventListener('click', () => {
        body.querySelectorAll('[data-param]').forEach(inp => { const v = Number(inp.value); if (Number.isFinite(v) && v > 0) ind.params[inp.dataset.param] = inp.dataset.param === 'length' || inp.dataset.param === 'window' || inp.dataset.param === 'fast' || inp.dataset.param === 'slow' || inp.dataset.param === 'signal' ? Math.max(1, Math.round(v)) : v; });
        const col = body.querySelector('#indColor'); if (col) ind.color = col.value;
        saveSettings(); renderChart(); renderObjectTree(); closeModal();
      });
      body.querySelector('#indDefaults').addEventListener('click', () => { ind.params = Object.assign({}, def.defaults); delete ind.color; saveSettings(); renderChart(); closeModal(); });
    });
  }
  function openAlertDialog() {
    openModal('Create alert', `<div class="form-grid"><label>Condition</label><select id="alType">${Object.entries(S.ALERT_TYPES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select><label>Value</label><input id="alValue" type="number" step="any" value="10" /><label>Sound</label><label class="check" style="color:inherit"><input id="alSound" type="checkbox" checked /> Play a beep</label></div><p class="fine" style="padding:0 20px">Alerts are checked each time a new round is added (manually or by screen capture). They describe what happened — they are not signals to bet.</p><div class="modal-actions"><button class="btn" id="alCancel" type="button">Cancel</button><button class="btn-primary" id="alCreate" type="button">Create</button></div>`, body => {
      const type = body.querySelector('#alType'), val = body.querySelector('#alValue');
      type.addEventListener('change', () => { val.value = { gte: 10, lt: 1.2, pinkGap: 30, blueStreak: 5 }[type.value]; });
      body.querySelector('#alCancel').addEventListener('click', closeModal);
      body.querySelector('#alCreate').addEventListener('click', () => { const v = Number(val.value); if (!Number.isFinite(v) || v <= 0) return; alerts.push({ id: Date.now().toString(36), type: type.value, value: type.value === 'pinkGap' || type.value === 'blueStreak' ? Math.round(v) : v, sound: body.querySelector('#alSound').checked, active: true, fired: 0 }); saveAlerts(); renderAlerts(); closeModal(); toast('Alert created', S.ALERT_TYPES[type.value].describe(v)); });
    });
  }
  function saveAlerts() { localStorage.setItem(alertsKey, JSON.stringify(alerts)); }

  /* ---------------- replay ---------------- */
  function startReplayPick() { if (!state.records.length) { toast('Replay', 'Add some rounds first.'); return; } $('replayBar').hidden = false; $('replayInfo').textContent = 'Click a bar on the chart to start the replay from there'; if (state.replay.active) exitReplay(true); engine.setReplayPick(true); }
  function startReplayAt(cut) { state.replay.active = true; state.replay.cut = Math.max(1, Math.min(state.records.length, cut)); $('replayBar').hidden = false; $('replayButton').classList.add('active'); render(); updateReplayInfo(); }
  function stepReplay() { if (!state.replay.active) return; if (state.replay.cut >= state.records.length) { pauseReplay(); toast('Replay', 'Reached the latest round.'); return; } state.replay.cut = Math.min(state.records.length, state.replay.cut + settings.interval); render(); updateReplayInfo(); }
  function pauseReplay() { if (state.replay.timer) clearInterval(state.replay.timer); state.replay.timer = null; $('replayPlay').textContent = 'Play ▶'; }
  function playReplay() { if (state.replay.timer) { pauseReplay(); return; } if (!state.replay.active) return; state.replay.timer = setInterval(stepReplay, Number($('replaySpeed').value)); $('replayPlay').textContent = 'Pause ❚❚'; }
  function exitReplay(keepBar) { pauseReplay(); state.replay.active = false; engine.setReplayPick(false); if (!keepBar) $('replayBar').hidden = true; $('replayButton').classList.remove('active'); render(); }
  function updateReplayInfo() { $('replayInfo').textContent = `Replay: round ${state.replay.cut} of ${state.records.length}`; }

  /* ---------------- right panel ---------------- */
  function renderWatchlist() {
    const recs = state.replay.active ? activeRecords() : state.records, vals = recs.map(r => r.value);
    const rows = [{ sym: 'MULT' }, { sym: 'EQ', target: settings.symbol === 'EQ' ? settings.target : 2 }, { sym: 'HEAT' }, { sym: 'HITS', target: settings.symbol === 'HITS' ? settings.target : 2 }];
    $('watchlist').innerHTML = rows.map(r => {
      const fmt = formatterFor(r.sym), path = S.pricePath(vals, r.sym, { target: r.target || 2 });
      let last = null, prev = null;
      if (r.sym === 'MULT') { last = vals.at(-1); prev = vals.at(-2); } else if (path && vals.length) { last = path.at(-1); prev = path.at(-2); }
      const ch = last !== null && last !== undefined && prev !== null && prev !== undefined ? last - prev : null, pct = ch !== null && prev ? ch / Math.abs(prev) * 100 : null, cls = ch === null ? 'muted' : ch >= 0 ? 'up' : 'down';
      const active = settings.symbol === r.sym && (!r.target || r.target === settings.target);
      const badge = { MULT: ['×', '#2962ff'], EQ: ['$', '#089981'], HEAT: ['H', '#f7525f'], HITS: ['%', '#a875ff'] }[r.sym];
      return `<button class="wl-row${active ? ' active' : ''}" data-sym="${r.sym}" data-target="${r.target || ''}" type="button"><span class="wl-sym"><i style="background:${badge[1]}">${badge[0]}</i>${esc(S.tickerOf(r.sym, r.target || 2).replace('AVTR:', ''))}</span><span>${last === null || last === undefined ? '—' : esc(fmt(last))}</span><span class="${cls}">${ch === null ? '' : esc(signed(ch, v => fmt(v).replace(/[xu]$/, '')))}</span><span class="${cls}">${pct === null ? '' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`}</span></button>`;
    }).join('');
    $('watchlist').querySelectorAll('[data-sym]').forEach(b => b.addEventListener('click', () => setSymbol(b.dataset.sym, b.dataset.target || null)));
  }
  function renderDetails() {
    const all = values(), info = S.symbolInfo(settings.symbol), fmt = formatterFor(settings.symbol), bars = state.chartBars;
    $('detTicker').textContent = ticker(); $('detName').textContent = info.name;
    if (!all.length) { $('detLast').textContent = '—'; $('detChange').textContent = ''; $('detCategory').textContent = 'No rounds yet'; $('keyStats').innerHTML = ''; return; }
    const lastBar = bars.at(-1), prevBar = bars.at(-2), ch = prevBar ? lastBar.c - prevBar.c : 0;
    $('detLast').textContent = fmt(lastBar.c); $('detChange').className = ch >= 0 ? 'up' : 'down'; $('detChange').textContent = prevBar ? `${signed(ch, v => fmt(v))}  (${prevBar.c ? `${(ch / Math.abs(prevBar.c) * 100).toFixed(2)}%` : '—'})` : '';
    const lastCat = C.categoryOf(all.at(-1));
    $('detCategory').innerHTML = `Last round <b class="${lastCat.key}">${fmtMult(all.at(-1))}</b> · <span class="cat-chip ${lastCat.key}">${lastCat.label.toUpperCase()}</span>`;
    const windowSize = Math.max(10, Math.floor(number('window', 50))), current = all.slice(-windowSize), f = C.frequency(current);
    const since = th => { for (let i = all.length - 1; i >= 0; i -= 1) if (all[i] >= th) return all.length - 1 - i; return all.length; };
    const st = S.streak(all, 2).at(-1), runs = C.chains(current).byCategory;
    const lastPink = [...all].reverse().find(v => v >= 10);
    const kv = [['Rounds', all.length.toLocaleString()], ['Window', `${current.length}`], ['Average', fmtMult(C.average(current))], ['Median', fmtMult(C.median(current))], ['Max (window)', fmtMult(Math.max(...current))], ['Last pink', lastPink ? fmtMult(lastPink) : '—'],
      ['Blue %', C.percent(f.shares.blue, 1)], ['Purple %', C.percent(f.shares.purple, 1)], ['Pink %', C.percent(f.shares.pink, 1)], ['Since pink', `${since(10)} rounds`], ['Since ≥2x', `${since(2)} rounds`], ['Streak', st > 0 ? `${st} ≥2x` : `${-st} blue`], ['Longest blue', `${runs.blue.longest}`], ['Longest ≥2x', `${Math.max(runs.purple.longest, runs.pink.longest)}`]];
    $('keyStats').innerHTML = kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  }
  function renderDataWindow(i) {
    const bars = engine.displayBars(), bar = bars[i === null || i === undefined ? bars.length - 1 : i];
    if (!bar) { $('dataWindow').innerHTML = '<p class="empty">Move the cursor over the chart.</p>'; return; }
    const fmt = formatterFor(settings.symbol), raw = state.chartBars[bars.indexOf(bar)] || bar;
    let html = `<div class="dw-group"><h4>${esc(ticker())} · ${esc(intervalLabel(settings.interval))}</h4>${[['Rounds', bar.n > 1 ? `#${bar.start + 1} – #${bar.end + 1}` : `#${bar.start + 1}`], ['Time', bar.t ? new Date(bar.t).toLocaleString() : '—'], ['Open', fmt(bar.o)], ['High', fmt(bar.h)], ['Low', fmt(bar.l)], ['Close', fmt(bar.c)], ['Max round', fmtMult(raw.maxMult)], ['Min round', fmtMult(raw.minMult)], ['Blue / Purple / Pink', `${raw.counts.blue} / ${raw.counts.purple} / ${raw.counts.pink}`]].map(([k, v]) => `<div class="dw-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
    (state.chartLegends || []).forEach(l => { const items = l.fn(bars.indexOf(bar)) || []; html += `<div class="dw-group"><h4>${esc(l.title)}</h4>${items.map((it, k) => `<div class="dw-row"><span>${k ? `#${k + 1}` : 'Value'}</span><b style="color:${it.c}">${esc(it.t)}</b></div>`).join('')}</div>`; });
    $('dataWindow').innerHTML = html;
  }
  function renderAlerts() {
    $('alertList').innerHTML = alerts.length ? alerts.map(a => `<div class="alert-item"><div><b>${esc(S.ALERT_TYPES[a.type].describe(a.value))}</b><small>${a.active ? 'Active' : 'Paused'} · fired ${a.fired || 0}×</small></div><button data-al-toggle="${a.id}" title="${a.active ? 'Pause' : 'Resume'}">${a.active ? '❚❚' : '▶'}</button><button data-al-del="${a.id}" title="Delete">${svgIcon('i-trash')}</button></div>`).join('') : '<p class="empty">No alerts. Create one to get notified about pink gaps, blue streaks or big multipliers.</p>';
    $('alertList').querySelectorAll('[data-al-toggle]').forEach(b => b.addEventListener('click', () => { const a = alerts.find(x => x.id === b.dataset.alToggle); a.active = !a.active; saveAlerts(); renderAlerts(); }));
    $('alertList').querySelectorAll('[data-al-del]').forEach(b => b.addEventListener('click', () => { alerts = alerts.filter(x => x.id !== b.dataset.alDel); saveAlerts(); renderAlerts(); }));
    $('alertLog').innerHTML = state.alertLog.length ? state.alertLog.slice(-30).reverse().map(l => `<div class="log-item">${esc(l.text)}<small>${esc(l.time)}</small></div>`).join('') : '<p class="empty">Nothing triggered yet.</p>';
    $('alertBadge').hidden = !state.unseenAlerts; $('alertBadge').textContent = state.unseenAlerts;
  }
  function checkAlerts() {
    const all = state.records.map(r => r.value);
    alerts.forEach(a => {
      if (!a.active || !S.alertTriggered(a, all)) return;
      a.fired = (a.fired || 0) + 1; const text = `${S.ALERT_TYPES[a.type].describe(a.value)} — round #${all.length} = ${fmtMult(all.at(-1))}`;
      state.alertLog.push({ text, time: new Date().toLocaleTimeString() }); if (settings.rightPanel !== 'alerts') state.unseenAlerts += 1;
      toast('Alert triggered', text, 'alert'); if (a.sound) beep();
    });
    saveAlerts(); renderAlerts();
  }
  function renderObjectTree() {
    const drawings = engine.drawings, names = { trend: 'Trend line', ray: 'Ray', hline: 'Horizontal line', vline: 'Vertical line', rect: 'Rectangle', fib: 'Fib retracement', text: 'Text' };
    const fmt = formatterFor(settings.symbol);
    let html = `<div class="det-section">Indicators</div>` + (settings.indicators.length ? settings.indicators.map(ind => `<div class="obj-item"><span>${esc(indTitle(ind))}${ind.hidden ? ' <small class="muted">(hidden)</small>' : ''}</span><button data-obj-ind="${ind.uid}" data-act="eye" title="Hide / show">${svgIcon('i-eye')}</button><button data-obj-ind="${ind.uid}" data-act="gear" title="Settings">${svgIcon('i-gear')}</button><button data-obj-ind="${ind.uid}" data-act="remove" title="Remove">${svgIcon('i-trash')}</button></div>`).join('') : '<p class="empty">None</p>');
    html += `<div class="det-section">Drawings on ${esc(ticker())}</div>` + (drawings.length ? drawings.map((d, k) => `<div class="obj-item"><span>${esc(names[d.type] || d.type)} <small class="muted">${d.type === 'text' ? esc(d.text) : esc(fmt(d.points[0].v))}</small></span><button data-obj-dr="${k}" title="Remove">${svgIcon('i-trash')}</button></div>`).join('') : '<p class="empty">None — use the tools on the left.</p>');
    $('objectTree').innerHTML = html;
    $('objectTree').querySelectorAll('[data-obj-ind]').forEach(b => b.addEventListener('click', () => indicatorAction(b.dataset.objInd, b.dataset.act)));
    $('objectTree').querySelectorAll('[data-obj-dr]').forEach(b => b.addEventListener('click', () => { engine.drawings.splice(Number(b.dataset.objDr), 1); engine._drawingsChanged(); engine.render(); }));
  }
  function showRightPanel(name) {
    const panel = $('rightPanel');
    if (settings.rightPanel === name && !panel.classList.contains('closed')) { panel.classList.add('closed'); document.querySelectorAll('.rs-btn[data-rp]').forEach(b => b.classList.remove('active')); return; }
    panel.classList.remove('closed'); settings.rightPanel = name; saveSettings();
    document.querySelectorAll('.rs-btn[data-rp]').forEach(b => b.classList.toggle('active', b.dataset.rp === name));
    document.querySelectorAll('.rp-page').forEach(p => p.classList.toggle('active', p.dataset.rp === name));
    if (name === 'alerts') { state.unseenAlerts = 0; renderAlerts(); }
    if (name === 'datawindow') renderDataWindow(state.hoverIndex);
    if (name === 'objects') renderObjectTree();
  }

  /* ---------------- bottom panel ---------------- */
  function showTab(name) {
    settings.tab = name; saveSettings();
    document.querySelectorAll('.bp-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.bp-page').forEach(p => p.classList.toggle('active', p.dataset.page === name));
    if (settings.bottomCollapsed) { settings.bottomCollapsed = false; applyBottom(); }
    if (name === 'edge') renderEdge();
    if (name === 'capture') { if (settings.bottomHeight < 420) { settings.bottomHeight = Math.min(window.innerHeight * 0.6, 460); applyBottom(); } updateRegionPreview(); syncRegionOverlay(); }
  }
  function applyBottom() { const bp = $('bottomPanel'); bp.style.height = `${settings.bottomHeight}px`; bp.classList.toggle('collapsed', settings.bottomCollapsed); }

  function renderTape() {
    const recs = activeRecords();
    if (!recs.length) { $('tapeBody').innerHTML = '<tr><td colspan="8" class="empty">No rounds yet. Type a multiplier in “Add round” at the top, paste a list in the Data tab, or start screen capture.</td></tr>'; return; }
    const start = Math.max(0, recs.length - 200);
    $('tapeBody').innerHTML = recs.slice(start).map((row, k) => ({ row, idx: start + k })).reverse().map(({ row, idx }) => {
      const prev = recs[idx - 1], ch = prev ? row.value - prev.value : null, key = catKey(row.value), t = row.timestamp ? new Date(row.timestamp) : null;
      return `<tr><td>#${idx + 1}</td><td><b class="${key}">${fmtMult(row.value)}</b></td><td><span class="cat-chip ${key}">${C.categoryOf(row.value).label}</span></td><td class="${ch === null ? '' : ch >= 0 ? 'up' : 'down'}">${ch === null ? '' : `${ch >= 0 ? '+' : '−'}${Math.abs(ch).toFixed(2)}`}</td><td>${t && !Number.isNaN(t.getTime()) ? esc(t.toLocaleTimeString()) : ''}</td><td>${esc(row.source)}</td><td>${row.confidence === null || row.confidence === undefined ? '' : `${Math.round(row.confidence * 100)}%`}</td><td><button class="row-del" data-id="${esc(row.id)}" title="Remove this record" type="button">×</button></td></tr>`;
    }).join('');
    $('tapeBody').querySelectorAll('.row-del').forEach(button => button.addEventListener('click', () => { state.records = state.records.filter(row => row.id !== button.dataset.id); save(); render(); }));
  }

  function renderStats() {
    const all = values(), windowSize = Math.max(10, Math.floor(number('window', 50))), current = all.slice(-windowSize), f = C.frequency(current), model = C.regime(current, all), transition = C.transitionMatrix(current);
    $('distributionWindow').textContent = `${current.length} rounds`;
    $('distribution').innerHTML = C.CATEGORIES.map(category => `<div class="dist-row"><span class="${category.key}"><i class="swatch"></i>${category.label}</span><b>${f.counts[category.key]}</b><em>${C.percent(f.shares[category.key], 1)}</em><div class="dist-track"><i class="${category.key}" style="width:${f.shares[category.key] * 100}%"></i></div></div>`).join('');
    const ratio = value => value === null ? '—' : `${value.toFixed(2)} : 1`;
    $('ratioStrip').innerHTML = `<span>Purple : Pink <b>${ratio(f.purplePink)}</b></span><span>Blue : Purple <b>${ratio(f.bluePurple)}</b></span><span>Blue : Pink <b>${ratio(f.bluePink)}</b></span>`;
    const rowN = from => Object.values(transition.counts[from]).reduce((a, b) => a + b, 0);
    const cell = (from, to) => transition.probabilities[from][to] === null ? '—' : C.percent(transition.probabilities[from][to], 0);
    $('transitionMatrix').innerHTML = `<table><thead><tr><th>From \\ To</th>${C.CATEGORIES.map(c => `<th class="${c.key}">${c.label}</th>`).join('')}<th>n</th></tr></thead><tbody>${C.CATEGORIES.map(from => `<tr><th class="${from.key}">${from.label}</th>${C.CATEGORIES.map(to => `<td class="${rowN(from.key) < 30 ? 'thin' : ''}" title="${transition.counts[from.key][to.key]} of ${rowN(from.key)}">${cell(from.key, to.key)}</td>`).join('')}<td class="muted">${rowN(from.key)}</td></tr>`).join('')}</tbody></table>`;
    const chainData = C.chains(current), spacingData = C.spacing(current);
    $('chainStats').innerHTML = C.CATEGORIES.map(category => { const item = chainData.byCategory[category.key]; return `<div class="stat-line"><b class="${category.key}">${category.label}</b><span>${item.totalStacks} stacks · avg ${item.averageLength.toFixed(1)} · max ${item.longest}</span><small>2: ${item.length2} · 3: ${item.length3} · 4+: ${item.length4Plus}</small></div>`; }).join('');
    $('spacingStats').innerHTML = C.CATEGORIES.map(category => { const item = spacingData[category.key]; return `<div class="stat-line"><b class="${category.key}">${category.label}</b><span>${item.observations} hits · median gap ${item.median.toFixed(1)}</span><small>min ${item.min} · max ${item.max} · mean ${item.average.toFixed(1)}</small></div>`; }).join('');
    const decimal = C.blueDecimals(current), max = Math.max(1, ...decimal.bins.map(bin => bin.count));
    $('decimalHistogram').innerHTML = decimal.bins.map(bin => `<div title="${bin.count}"><i style="height:${Math.max(2, bin.count / max * 100)}%"></i><span>.${String(Math.round(bin.from * 100)).padStart(2, '0')}</span></div>`).join('');
    $('decimalSummary').textContent = decimal.n ? `${decimal.n} blue rounds · avg decimal .${String(Math.round(decimal.average * 100)).padStart(2, '0')} · ${C.percent(decimal.above50)} ≥ .50 · ${C.percent(decimal.upperBlue)} in 1.50–1.99x` : 'No blue rounds in this window.';
    $('wholeRanking').innerHTML = C.wholeNumbers(all).slice(0, 6).map(item => `<li><span>${item.value}x</span><b>${item.count}</b><small>${C.percent(item.share, 1)}</small></li>`).join('') || '<li class="muted">No values yet.</li>';
    $('regimeLabel').textContent = model.label; $('regimeTag').textContent = `${model.score.toFixed(0)} / 100`; $('regimeExplanation').textContent = model.explanation;
    $('regimeContributions').innerHTML = model.contributions.map(item => `<div><span>${esc(item.key.replace(/([A-Z])/g, ' $1'))}<b>${item.points.toFixed(1)} / ${item.weight}</b></span><i><em style="width:${item.strength * 100}%"></em></i></div>`).join('');
    $('regimeMeter').style.left = `${model.score}%`; $('headerRegime').textContent = all.length >= 10 ? `${model.label} · ${model.score.toFixed(0)}/100` : 'AWAITING DATA (10+ rounds)';
    $('headerRegime').className = `regime-text ${model.score >= 70 ? 'pink' : model.score >= 40 ? 'purple' : 'blue'}`;
  }

  function wilsonDisplay(p, n) { if (!n) return [0, 1]; const z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - m), Math.min(1, c + m)]; }
  function walkForwardCached(all, target) { const key = `${all.length}|${target}|${all.at(-1)}|${all[0]}`; if (!state.wfCache[key]) state.wfCache = { [key]: C.walkForward(all, target) }; return state.wfCache[key]; }
  function renderForecast() {
    const all = values(), target = number('target', 2), windowSize = Math.max(10, Math.floor(number('window', 50))), current = all.slice(-windowSize);
    const transition = C.transitionMatrix(current), f = C.frequency(current), last = all.length ? catKey(all.at(-1)) : null;
    const probabilities = last && transition.probabilities[last].blue !== null ? transition.probabilities[last] : f.shares;
    $('predictionBars').innerHTML = C.CATEGORIES.map(category => `<div><span class="${category.key}">${category.label}</span><i><b class="${category.key}" style="width:${(probabilities[category.key] || 0) * 100}%"></b></i><em>${probabilities[category.key] === null || !all.length ? '—' : C.percent(probabilities[category.key], 0)}</em></div>`).join('');
    $('predictionSource').textContent = last ? `after ${last}` : 'baseline';
    const rowSamples = last ? Object.values(transition.counts[last]).reduce((a, b) => a + b, 0) : 0;
    const topKey = C.CATEGORIES.reduce((b, c) => (probabilities[c.key] || 0) > (probabilities[b] || 0) ? c.key : b, 'blue'), ci = wilsonDisplay(probabilities[topKey] || 0, rowSamples);
    $('predictionNote').textContent = !all.length ? 'Add rounds to see observed transition frequencies.' : rowSamples ? `Based on ${rowSamples} earlier ${last} rounds in the window (${topKey} 95% range ${C.percent(ci[0])}–${C.percent(ci[1])}).${rowSamples < 30 ? ' Small sample: these percentages swing a lot by chance.' : ''} In a fair game past rounds don't predict the next one — see Edge Check.` : 'No transitions from this category yet — showing the overall mix.';
    const sequence = all.slice(-2).map(catKey), conditional = C.conditionalProbability(all, sequence), targetEstimate = C.targetForecast(all, target), validation = walkForwardCached(all, target);
    $('conditionLabel').textContent = sequence.length === 2 ? sequence.join(' → ') : 'no context';
    $('conditionalPink').textContent = conditional.probabilities.pink === null ? '—' : C.percent(conditional.probabilities.pink, 1);
    const w = wilsonDisplay(conditional.probabilities.pink || 0, conditional.samples);
    $('conditionalDetail').textContent = conditional.samples ? `${conditional.samples} exact matches · 95% interval ${C.percent(w[0])}–${C.percent(w[1])}.` : 'No exact historical matches.';
    $('targetProbability').textContent = all.length ? C.percent(targetEstimate.probability, 1) : '—';
    $('targetDetail').textContent = all.length ? `${targetEstimate.source} · baseline ${C.percent(targetEstimate.baseline, 1)} · 95% interval ${C.percent(targetEstimate.interval[0])}–${C.percent(targetEstimate.interval[1])}` : '';
    $('brierDelta').textContent = validation.available ? `${validation.improvement >= 0 ? '+' : ''}${validation.improvement.toFixed(4)}` : '—';
    $('brierDetail').textContent = validation.available ? `${validation.samples} forward-only forecasts · model ${validation.brier.toFixed(4)} vs baseline ${validation.baselineBrier.toFixed(4)}` : validation.reason;
    $('backtestStatus').textContent = validation.available ? (validation.improvement > 0 ? 'beat baseline' : 'no edge shown') : 'pending';
    const confidence = Math.min(100, Math.round(Math.min(1, all.length / 250) * 45 + Math.min(1, targetEstimate.samples / 30) * 35 + (validation.available ? 10 : 0)));
    $('evidence').textContent = `${confidence}%`;
    const signal = validation.available && validation.improvement > 0 && targetEstimate.interval[0] > 1 / target && confidence >= 65 ? 'CONTROLLED RESEARCH TEST' : 'WATCH ONLY';
    $('signal').textContent = signal;
    $('signalReason').textContent = signal === 'WATCH ONLY' ? 'No validated positive edge. Treat everything as descriptive research.' : 'Forward-only metrics and conservative checks passed; no wager is initiated.';
    state.latest = { targetEstimate, validation, confidence, signal };
  }
  function renderProtocol() {
    if (!state.latest) return;
    const { targetEstimate, validation, confidence } = state.latest;
    const result = P.evaluateProtocol({ target: number('target', 2), modelProbability: targetEstimate.interval[0], baselineProbability: targetEstimate.baseline, reliability: number('reliability', 50), bankroll: number('bankroll', 100), maxStake: number('maxStake', 1), confidence, backtestImprovement: validation.available ? validation.improvement : -1 });
    $('protocolResult').innerHTML = `<strong>${esc(result.action)}</strong><span>${esc(result.reason)}</span><small>Lower 95% bound ${C.percent(targetEstimate.interval[0])} · reliability-adjusted EV ${result.expectedValue >= 0 ? '+' : ''}${result.expectedValue.toFixed(3)} · cap ${(result.fraction * 100).toFixed(2)}%</small>`;
  }
  function renderTester() {
    const all = values(), scope = $('testerScope').value, windowSize = Math.max(10, Math.floor(number('window', 50))), vals = scope === 'window' ? all.slice(-windowSize) : all;
    const T = Math.max(1.01, number('testerTarget', 2)), stake = Math.max(0.01, number('testerStake', 1)), r = S.flatBet(vals, T), money = v => `${v >= 0 ? '+' : '−'}${Math.abs(v * stake).toFixed(2)}`;
    const items = [['Net profit', money(r.net), r.net >= 0 ? 'up' : 'down'], ['Rounds', r.trades.toLocaleString(), ''], ['Win rate', C.percent(r.winRate, 1), r.winRate >= r.breakeven ? 'up' : 'down'], ['Break-even rate', C.percent(r.breakeven, 1), 'muted'], ['Edge vs break-even', `${r.edge >= 0 ? '+' : ''}${(r.edge * 100).toFixed(2)} pts`, r.edge >= 0 ? 'up' : 'down'], ['Profit factor', r.profitFactor === null ? '—' : r.profitFactor.toFixed(2), r.profitFactor >= 1 ? 'up' : 'down'], ['Max drawdown', (r.maxDrawdown * stake).toFixed(2), 'down'], ['Avg per round', money(r.avgTrade), r.avgTrade >= 0 ? 'up' : 'down'], ['Worst losing run', `${r.worstLosingRun}`, '']];
    $('testerSummary').innerHTML = items.map(([k, v, cls]) => `<div><span>${esc(k)}</span><b class="${cls}">${esc(v)}</b></div>`).join('');
    const sweep = S.targetSweep(vals, [1.1, 1.2, 1.5, 2, 3, 5, 10, 20, 50, 100]);
    $('sweepTable').innerHTML = `<thead><tr><th>Cash-out</th><th>Hits</th><th>Hit %</th><th>Need</th><th>Net</th><th>/100 rounds</th></tr></thead><tbody>${sweep.map(s => `<tr data-sweep="${s.target}" style="cursor:pointer${Math.abs(s.target - T) < 1e-9 ? ';background:var(--active-bg)' : ''}"><td>${S.trimNum(s.target)}x</td><td>${s.wins}</td><td class="${s.winRate >= s.breakeven ? 'up' : 'down'}">${C.percent(s.winRate, 1)}</td><td class="muted">${C.percent(s.breakeven, 1)}</td><td class="${s.net >= 0 ? 'up' : 'down'}">${money(s.net)}</td><td class="${s.avgTrade >= 0 ? 'up' : 'down'}">${money(s.avgTrade * 100)}</td></tr>`).join('')}</tbody>`;
    $('sweepTable').querySelectorAll('[data-sweep]').forEach(row => row.addEventListener('click', () => { $('testerTarget').value = row.dataset.sweep; renderTester(); }));
  }
  function renderEdge() {
    if (settings.tab !== 'edge') return;
    const all = values(), key = `${all.length}|${all[0]}|${all.at(-1)}|${number('window', 50)}`;
    if (state.edgeKey === key && state.edgeReport) return;
    const rep = E.edgeReport(all, { window: Math.max(10, Math.floor(number('window', 50))) }); state.edgeKey = key; state.edgeReport = rep;
    const titles = { fair: 'No exploitable pattern found', deviation: 'Possible deviation — re-test before trusting it', insufficient: 'Not enough data yet' };
    $('edgeVerdict').className = `edge-verdict ${rep.level}`;
    $('edgeVerdict').innerHTML = `<b>${esc(titles[rep.level])}</b>${esc(rep.verdict)}`;
    $('edgeAlpha').textContent = `flag if p < ${rep.alpha.toFixed(4)}`;
    const pfmt = p => p < 0.0001 ? '<0.0001' : p.toFixed(4);
    $('edgeTests').innerHTML = `<thead><tr><th>Test</th><th>Observed</th><th>p-value</th><th>Result</th></tr></thead><tbody>${rep.tests.map(t => {
      const tag = !t.available ? '<span class="tag na">Needs more data</span>' : t.flag ? '<span class="tag flag">Flagged</span>' : t.weak ? '<span class="tag weak">Weak — likely noise</span>' : '<span class="tag ok">Consistent with chance</span>';
      return `<tr><td><b>${esc(t.name)}</b><small>${esc(t.question)}</small></td><td>${esc(t.stat)}</td><td>${t.available ? pfmt(t.p) : '—'}</td><td>${tag}</td></tr>`;
    }).join('')}</tbody>`;
    $('edgeFit').innerHTML = `<thead><tr><th>≥ x</th><th>Rounds</th><th>Observed</th><th>Expected</th><th>95% range</th><th></th></tr></thead><tbody>${rep.fit.map(f => {
      const inside = f.expected >= f.interval[0] && f.expected <= f.interval[1];
      return `<tr><td>${S.trimNum(f.threshold)}x</td><td>${f.hits}</td><td>${C.percent(f.observed, 1)}</td><td class="muted">${C.percent(f.expected, 1)}</td><td>${C.percent(f.interval[0], 1)}–${C.percent(f.interval[1], 1)}</td><td>${f.n ? (inside ? '<span class="tag ok">ok</span>' : '<span class="tag weak">outside</span>') : ''}</td></tr>`;
    }).join('')}</tbody>`;
  }
  function renderFooter() {
    const recs = activeRecords();
    $('footerInfo').innerHTML = `${state.replay.active ? '<b class="down">REPLAY</b> · ' : ''}${recs.length.toLocaleString()} rounds · ${state.chartBars.length.toLocaleString()} bars · ${settings.interval} round${settings.interval > 1 ? 's' : ''}/bar · research only, not a prediction`;
  }

  function render() {
    renderChart(); renderWatchlist(); renderDetails(); renderTape(); renderStats(); renderForecast(); renderProtocol(); renderTester(); renderFooter(); renderCaptureQueue(); renderObjectTree(); renderEdge();
    if (settings.rightPanel === 'datawindow') renderDataWindow(state.hoverIndex);
  }

  /* ---------------- data entry ---------------- */
  function status(msg) { $('entryStatus').textContent = msg; }
  function add(value, source) {
    if (!Number.isFinite(value) || value < 1) { toast('Invalid multiplier', 'Enter a value of 1.00x or above.'); return; }
    state.records.push(record(value, source)); save(); $('quickAdd').value = '';
    render(); checkAlerts();
  }
  function bulk(mode) {
    const parsed = C.parseMultipliers($('sequence').value); if (!parsed.values.length) { status('No valid multipliers found.'); return; }
    const list = C.toChronological(parsed.values, $('orientation').value);
    state.records = mode === 'replace' ? list.map(value => record(value, 'bulk')) : state.records.concat(list.map(value => record(value, 'bulk')));
    save(); status(`${list.length} rounds ${mode === 'replace' ? 'replaced local history' : 'appended'}.`); if (state.replay.active) exitReplay(); render(); engine.resetView();
  }
  function loadDemo() { $('sequence').value = sample; $('orientation').value = 'oldest'; bulk('replace'); toast('Demo data loaded', `${state.records.length} sample rounds. Replace them with your own history in the Data tab.`); }

  /* ---------------- screen capture (unchanged logic) ---------------- */
  function setCaptureStatus(message) { $('captureStatus').textContent = message; }
  function updateCapturePill() {
    const pill = $('capturePill');
    pill.textContent = state.monitoring ? 'CAPTURE LIVE' : state.stream ? 'SCREEN SHARED' : 'CAPTURE OFF';
    pill.className = `pill${state.monitoring ? ' live' : state.stream ? ' warn' : ''}`;
  }
  function updateRegionPreview() {
    const box = $('regionBox');
    if (!state.region) { box.hidden = true; $('regionHint').hidden = false; return; }
    box.hidden = false; $('regionHint').hidden = true;
    box.style.left = `${state.region.left * 100}%`; box.style.top = `${state.region.top * 100}%`; box.style.width = `${state.region.width * 100}%`; box.style.height = `${state.region.height * 100}%`;
  }
  function syncRegionOverlay() {
    const stage = $('captureStage'), video = $('captureVideo'), overlay = $('regionOverlay');
    if (stage.hidden || !video.videoWidth || !video.videoHeight) return;
    const stageBounds = stage.getBoundingClientRect(), videoBounds = video.getBoundingClientRect();
    const sourceRatio = video.videoWidth / video.videoHeight, boxRatio = videoBounds.width / videoBounds.height;
    let width = videoBounds.width, height = videoBounds.height, left = videoBounds.left - stageBounds.left, top = videoBounds.top - stageBounds.top;
    if (sourceRatio > boxRatio) { height = videoBounds.width / sourceRatio; top += (videoBounds.height - height) / 2; } else { width = videoBounds.height * sourceRatio; left += (videoBounds.width - width) / 2; }
    Object.assign(overlay.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, right: 'auto', bottom: 'auto' });
  }
  function renderCaptureQueue() {
    $('captureQueue').innerHTML = state.pendingOCR.length ? `<div class="capture-queue-title">PLEASE CHECK THESE READS</div>${state.pendingOCR.map(item => `<div class="capture-queue-row"><span>${esc(fmtMult(item.value))} <small>${Math.round(item.confidence)}% sure</small></span><button data-ocr-accept="${item.id}" type="button">ADD</button><button data-ocr-ignore="${item.id}" class="ignore-read" type="button">IGNORE</button></div>`).join('')}` : '';
    $('captureQueue').querySelectorAll('[data-ocr-accept]').forEach(button => button.addEventListener('click', () => {
      const pending = state.pendingOCR.find(item => item.id === button.dataset.ocrAccept);
      if (pending) state.records.push(record(pending.value, 'ocr-confirmed', pending.confidence));
      state.pendingOCR = state.pendingOCR.filter(item => item.id !== button.dataset.ocrAccept);
      save(); render(); checkAlerts();
    }));
    $('captureQueue').querySelectorAll('[data-ocr-ignore]').forEach(button => button.addEventListener('click', () => { state.pendingOCR = state.pendingOCR.filter(item => item.id !== button.dataset.ocrIgnore); renderCaptureQueue(); }));
  }
  function refreshCaptureControls() {
    const shared = !!state.stream;
    $('drawRegion').disabled = !shared; $('drawRegion').textContent = state.region ? '2 · Redraw history box' : '2 · Draw history box';
    $('toggleMonitor').disabled = !shared || !state.region; $('toggleMonitor').textContent = state.monitoring ? 'Pause auto capture' : '3 · Start auto capture';
    $('stopShare').disabled = !shared; updateRegionPreview(); updateCapturePill();
  }
  async function shareScreen() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { setCaptureStatus('This browser does not support screen sharing. Open the app in a current Chrome or Edge window.'); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 5, max: 10 } }, audio: false });
      if (state.stream) state.stream.getTracks().forEach(track => track.stop());
      state.stream = stream; $('captureVideo').srcObject = stream; $('captureStage').hidden = false;
      $('captureVideo').onloadedmetadata = async () => { await $('captureVideo').play().catch(() => {}); syncRegionOverlay(); refreshCaptureControls(); setCaptureStatus(`Screen shared at ${$('captureVideo').videoWidth} × ${$('captureVideo').videoHeight}. Draw around the Round History rows; exclude the large live multiplier.`); };
      stream.getVideoTracks()[0].addEventListener('ended', stopScreenShare, { once: true });
      refreshCaptureControls();
    } catch (error) { setCaptureStatus(error && error.name === 'NotAllowedError' ? 'Screen sharing was cancelled. Press Share game screen when you are ready.' : `Could not share this screen: ${error.message || error}`); }
  }
  function stopScreenShare() {
    if (state.monitorTimer) clearInterval(state.monitorTimer);
    state.monitorTimer = null; state.monitoring = false;
    const stream = state.stream; state.stream = null;
    if (stream) stream.getTracks().forEach(track => { if (track.readyState === 'live') track.stop(); });
    $('captureVideo').srcObject = null; $('captureStage').hidden = true; refreshCaptureControls();
    setCaptureStatus('Screen sharing stopped. Your saved results and box are kept on this device.');
  }
  function startDrawingRegion() {
    if (!state.stream) return; state.drawingRegion = true; state.draftRegion = null;
    $('regionOverlay').classList.add('drawing'); $('regionHint').hidden = false; $('regionHint').textContent = 'Box the Round History rows'; $('drawRegion').textContent = 'Draw box…';
    setCaptureStatus('Drag a rectangle around the multiplier results.');
  }
  function drawRegionBox(rect) { const box = $('regionBox'); box.hidden = false; Object.assign(box.style, { left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }); }
  function regionPointerDown(event) {
    if (!state.drawingRegion) return; event.preventDefault();
    const bounds = $('regionOverlay').getBoundingClientRect(), x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    state.draftRegion = { x, y, currentX: x, currentY: y }; $('regionOverlay').setPointerCapture(event.pointerId);
  }
  function regionPointerMove(event) {
    if (!state.drawingRegion || !state.draftRegion) return;
    const bounds = $('regionOverlay').getBoundingClientRect();
    state.draftRegion.currentX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)); state.draftRegion.currentY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    drawRegionBox({ left: Math.min(state.draftRegion.x, state.draftRegion.currentX), top: Math.min(state.draftRegion.y, state.draftRegion.currentY), width: Math.abs(state.draftRegion.currentX - state.draftRegion.x), height: Math.abs(state.draftRegion.currentY - state.draftRegion.y) });
  }
  function regionPointerUp() {
    if (!state.drawingRegion || !state.draftRegion) return;
    const draft = state.draftRegion, region = { left: Math.min(draft.x, draft.currentX), top: Math.min(draft.y, draft.currentY), width: Math.abs(draft.currentX - draft.x), height: Math.abs(draft.currentY - draft.y) };
    state.drawingRegion = false; state.draftRegion = null; $('regionOverlay').classList.remove('drawing');
    if (region.width < .025 || region.height < .025) { updateRegionPreview(); refreshCaptureControls(); setCaptureStatus('That box was too small. Draw a larger box around the results.'); return; }
    state.region = region; state.lastScreenSequence = []; saveCaptureState(); refreshCaptureControls(); setCaptureStatus('History box saved. Start auto capture to read new results.');
  }
  async function getOCRWorker() {
    if (state.worker) return state.worker;
    if (!window.Tesseract || typeof window.Tesseract.createWorker !== 'function') throw new Error('The offline OCR files could not be loaded. Reinstall or rebuild the app.');
    setCaptureStatus('Starting the on-device number reader…');
    const assetURL = path => new URL(path, window.location.href).href;
    state.worker = await window.Tesseract.createWorker('eng', 1, { workerPath: assetURL('ocr/worker.min.js'), corePath: assetURL('ocr/core'), langPath: assetURL('ocr/lang'), gzip: false, logger: message => { if (message.status === 'loading language traineddata' || message.status === 'loading tesseract core') setCaptureStatus('Preparing the on-device number reader…'); } });
    await state.worker.setParameters({ tessedit_char_whitelist: '0123456789.xX', tessedit_pageseg_mode: '6' });
    return state.worker;
  }
  function captureCanvas() {
    const video = $('captureVideo');
    if (!state.region || !video.videoWidth || !video.videoHeight) throw new Error('Share a screen and draw the history box first.');
    const sourceX = Math.round(state.region.left * video.videoWidth), sourceY = Math.round(state.region.top * video.videoHeight);
    const sourceWidth = Math.max(1, Math.round(state.region.width * video.videoWidth)), sourceHeight = Math.max(1, Math.round(state.region.height * video.videoHeight));
    const scale = Math.min(3, 2400 / sourceWidth), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sourceWidth * scale)); canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height), pixels = image.data;
    for (let index = 0; index < pixels.length; index += 4) { const luminance = .299 * pixels[index] + .587 * pixels[index + 1] + .114 * pixels[index + 2], ink = Math.max(0, Math.min(255, (luminance - 48) * (255 / 58))); pixels[index] = pixels[index + 1] = pixels[index + 2] = 255 - ink; }
    context.putImageData(image, 0, 0);
    return canvas;
  }
  function storeOCRValues(rows, autoThreshold) {
    const auto = rows.filter(row => row.confidence >= autoThreshold), review = rows.filter(row => row.confidence < autoThreshold);
    auto.forEach(row => state.records.push(record(row.value, 'ocr', row.confidence)));
    review.forEach(row => state.pendingOCR.push({ id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, value: row.value, confidence: row.confidence }));
    if (auto.length || review.length) save();
    if (auto.length) toast(`${auto.length} new round${auto.length > 1 ? 's' : ''} captured`, auto.map(r => fmtMult(r.value)).join('  '));
    return { added: auto.length, review: review.length };
  }
  async function scanScreen() {
    if (state.monitorBusy || !state.monitoring || !state.stream) return;
    state.monitorBusy = true;
    try {
      const worker = await getOCRWorker(), result = await worker.recognize(captureCanvas(), {}, { text: true, blocks: true });
      const current = C.parseOCRWords(result.data.words, result.data.text, result.data.confidence);
      if (current.length < 5) { setCaptureStatus(current.length ? `Only ${current.length} multipliers were read, so they were not imported. The box should include all small Round History rows and exclude the large live multiplier.` : 'No clear history multipliers were read. Redraw the box around all small Round History rows.'); return; }
      let side = state.newResultSide;
      if (!state.lastScreenSequence.length) {
        state.lastScreenSequence = current; const importVisibleHistory = !state.initializedCapture && $('importFirstScan').checked; state.initializedCapture = true; saveCaptureState();
        if (importVisibleHistory) { const rows = side === 'left' ? current.slice().reverse() : current, saved = storeOCRValues(rows, number('captureConfidence', 88)); setCaptureStatus(`First scan read ${current.length} visible results: ${saved.added} added automatically, ${saved.review} waiting for review.`); render(); }
        else setCaptureStatus(`Watching ${current.length} visible results. New results will be added automatically.`);
        return;
      }
      let delta = C.sequenceDelta(state.lastScreenSequence, current, side), directionDetected = false;
      if (!delta.matched) { const otherSide = side === 'left' ? 'right' : 'left', otherDelta = C.sequenceDelta(state.lastScreenSequence, current, otherSide); if (otherDelta.matched) { side = otherSide; delta = otherDelta; directionDetected = true; state.newResultSide = side; $('newResultSide').value = side; } }
      state.lastScreenSequence = current; saveCaptureState();
      if (!delta.matched) { setCaptureStatus('The visible history changed, but its overlap could not be matched safely. The new view is set as the baseline; future results will be tracked.'); return; }
      if (!delta.added.length) { setCaptureStatus(`Watching ${current.length} results. No new round detected.${directionDetected ? ` Result direction detected at the ${side} edge and saved.` : ''}`); return; }
      const rows = side === 'left' ? delta.added.slice().reverse() : delta.added, saved = storeOCRValues(rows, number('captureConfidence', 88));
      setCaptureStatus(`${delta.added.length} new result${delta.added.length === 1 ? '' : 's'} detected: ${saved.added} added, ${saved.review} waiting for review.${directionDetected ? ` Result direction detected at the ${side} edge and saved.` : ''}`);
      render(); if (saved.added) checkAlerts();
    } catch (error) { setCaptureStatus(`Capture paused after an error: ${error.message || error}`); pauseScreenCapture(); }
    finally { state.monitorBusy = false; }
  }
  function pauseScreenCapture() { if (state.monitorTimer) clearInterval(state.monitorTimer); state.monitorTimer = null; state.monitoring = false; refreshCaptureControls(); }
  async function toggleScreenCapture() {
    if (state.monitoring) { pauseScreenCapture(); setCaptureStatus('Auto capture paused. Press the same button to resume.'); return; }
    if (!state.stream || !state.region) { setCaptureStatus('Share your game screen and draw the results box first.'); return; }
    state.monitoring = true; refreshCaptureControls();
    try { await getOCRWorker(); await scanScreen(); if (state.monitoring) state.monitorTimer = setInterval(scanScreen, 1800); }
    catch (error) { pauseScreenCapture(); setCaptureStatus(`Could not start the on-device reader: ${error.message || error}`); }
  }

  /* ---------------- wiring ---------------- */
  document.documentElement.dataset.theme = settings.theme;
  $('newResultSide').value = state.newResultSide;
  $('quickAddForm').addEventListener('submit', e => { e.preventDefault(); add(C.parseMultipliers($('quickAdd').value).values[0], 'manual'); });
  $('undoRound').addEventListener('click', () => { const deleted = state.records.pop(); if (deleted) { save(); toast('Round removed', `${fmtMult(deleted.value)} (#${state.records.length + 1})`); render(); } });
  $('symbolButton').addEventListener('click', openSymbolSearch);
  $('intervalMore').addEventListener('click', e => { e.stopPropagation(); toggleMenu('intervalMenu'); });
  $('chartTypeButton').addEventListener('click', e => { e.stopPropagation(); toggleMenu('chartTypeMenu'); });
  document.querySelectorAll('.menu').forEach(m => m.addEventListener('click', e => e.stopPropagation()));
  document.addEventListener('click', closeMenus);
  $('indicatorsButton').addEventListener('click', openIndicators);
  $('alertButton').addEventListener('click', openAlertDialog);
  $('newAlert').addEventListener('click', openAlertDialog);
  $('replayButton').addEventListener('click', () => { if (state.replay.active) exitReplay(); else startReplayPick(); });
  $('replayStep').addEventListener('click', stepReplay); $('replayPlay').addEventListener('click', playReplay); $('replayPick').addEventListener('click', startReplayPick); $('replayExit').addEventListener('click', () => exitReplay());
  $('replaySpeed').addEventListener('change', () => { if (state.replay.timer) { pauseReplay(); playReplay(); } });
  $('themeButton').addEventListener('click', () => { settings.theme = settings.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = settings.theme; engine.setTheme(settings.theme); saveSettings(); renderChart(); });
  $('snapshotButton').addEventListener('click', () => { const link = document.createElement('a'); link.href = engine.snapshot(); link.download = `${ticker().replace(':', '_')}_${settings.interval}R.png`; link.click(); });
  $('fullscreenButton').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });
  $('logButton').addEventListener('click', () => { settings.log = !engine.log; saveSettings(); $('logButton').classList.toggle('active', engine.setLog(settings.log)); });
  $('autoButton').addEventListener('click', () => { const on = !engine.autoScale; engine.setAutoScale(on); $('autoButton').classList.toggle('active', on); });
  $('capturePill').addEventListener('click', () => showTab('capture'));
  document.querySelectorAll('.tool[data-tool]').forEach(b => b.addEventListener('click', () => selectTool(b.dataset.tool)));
  $('magnetTool').addEventListener('click', () => { const on = !$('magnetTool').classList.contains('active'); $('magnetTool').classList.toggle('active', on); engine.setMagnet(on); });
  $('hideDrawingsTool').addEventListener('click', () => { const on = !$('hideDrawingsTool').classList.contains('active'); $('hideDrawingsTool').classList.toggle('active', on); engine.setHideDrawings(on); });
  $('removeDrawingsTool').addEventListener('click', () => { if (!engine.drawings.length) return; if (window.confirm(`Remove all ${engine.drawings.length} drawings on ${ticker()}?`)) { engine.setDrawings([]); engine._drawingsChanged(); } });
  document.querySelectorAll('.rs-btn[data-rp]').forEach(b => b.addEventListener('click', () => showRightPanel(b.dataset.rp)));
  document.querySelectorAll('[data-open-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.openTab)));
  document.querySelectorAll('.bp-tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('bpToggle').addEventListener('click', () => { settings.bottomCollapsed = !settings.bottomCollapsed; applyBottom(); saveSettings(); });
  (function bindResizer() {
    const handle = $('bottomResizer'); let start = null;
    handle.addEventListener('pointerdown', e => { start = { y: e.clientY, h: $('bottomPanel').getBoundingClientRect().height }; handle.setPointerCapture(e.pointerId); handle.classList.add('dragging'); });
    handle.addEventListener('pointermove', e => { if (!start) return; settings.bottomHeight = Math.max(80, Math.min(window.innerHeight * 0.75, start.h - (e.clientY - start.y))); settings.bottomCollapsed = false; applyBottom(); });
    handle.addEventListener('pointerup', () => { start = null; handle.classList.remove('dragging'); saveSettings(); syncRegionOverlay(); });
  }());
  $('modalClose').addEventListener('click', closeModal);
  $('modalRoot').addEventListener('click', e => { if (e.target === $('modalRoot')) closeModal(); });
  $('appendHistory').addEventListener('click', () => bulk('append'));
  $('replaceHistory').addEventListener('click', () => { if (!state.records.length || window.confirm(`Replace all ${state.records.length} saved rounds with the pasted list?`)) bulk('replace'); });
  $('loadSample').addEventListener('click', () => { if (!state.records.length || window.confirm(`Replace your ${state.records.length} saved rounds with demo data?`)) loadDemo(); });
  $('clearHistory').addEventListener('click', () => { if (window.confirm(`Delete all ${state.records.length} saved rounds from this browser? Export a CSV first if you want a copy.`)) { state.records = []; save(); status('Local history cleared.'); if (state.replay.active) exitReplay(); render(); } });
  $('exportHistory').addEventListener('click', () => { const rows = ['round_id,timestamp,crash_multiplier,source,ocr_confidence,validation_status', ...state.records.map((row, index) => `${index + 1},${row.timestamp},${row.value},${row.source},${row.confidence === null ? '' : Math.round(row.confidence * 100)},${row.valid ? 'valid' : 'review'}`)]; const blob = new Blob([rows.join('\n')], { type: 'text/csv' }), link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'aviator-quant-history.csv'; link.click(); URL.revokeObjectURL(link.href); });
  $('csvFile').addEventListener('change', event => { const file = event.target.files[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { const parsed = C.parseCsv(reader.result); if (!parsed.length) { status('CSV had no valid multiplier column.'); return; } state.records = parsed.map(value => record(value, 'csv')); save(); status(`${parsed.length} CSV rounds imported in source order.`); render(); engine.resetView(); }; reader.readAsText(file); event.target.value = ''; });
  ['window', 'target'].forEach(id => $(id).addEventListener('change', render));
  ['bankroll', 'maxStake', 'reliability'].forEach(id => $(id).addEventListener('input', renderProtocol));
  ['testerTarget', 'testerStake', 'testerScope'].forEach(id => $(id).addEventListener('change', renderTester));
  $('openEquity').addEventListener('click', () => setSymbol('EQ', Math.max(1.01, number('testerTarget', 2))));
  $('shareScreen').addEventListener('click', shareScreen); $('drawRegion').addEventListener('click', startDrawingRegion); $('toggleMonitor').addEventListener('click', toggleScreenCapture); $('stopShare').addEventListener('click', stopScreenShare);
  $('regionOverlay').addEventListener('pointerdown', regionPointerDown); $('regionOverlay').addEventListener('pointermove', regionPointerMove); $('regionOverlay').addEventListener('pointerup', regionPointerUp); $('regionOverlay').addEventListener('pointercancel', regionPointerUp);
  window.addEventListener('resize', syncRegionOverlay);
  $('captureConfidence').addEventListener('input', () => { $('confidenceValue').textContent = `${$('captureConfidence').value}%`; });
  $('newResultSide').addEventListener('change', () => { state.newResultSide = $('newResultSide').value; state.lastScreenSequence = []; saveCaptureState(); setCaptureStatus('Result direction saved. The next scan will start a fresh baseline.'); });

  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
    if (e.key === 'Escape') { if (!$('modalRoot').hidden) { closeModal(); return; } closeMenus(); engine.cancel(); selectTool('cursor'); if (typing) document.activeElement.blur(); return; }
    if (typing || !$('modalRoot').hidden) return;
    if (e.altKey) { const map = { t: 'trend', h: 'hline', v: 'vline', f: 'fib', r: 'rect', m: 'measure' }, tool = map[e.key.toLowerCase()]; if (tool) { e.preventDefault(); selectTool(tool); } return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && engine.deleteSelected()) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (engine.drawings.length) { engine.drawings.pop(); engine._drawingsChanged(); engine.render(); } e.preventDefault(); return; }
    if (e.key === '/') { e.preventDefault(); openIndicators(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); if (state.replay.active) stepReplay(); else engine.panBy(5); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); engine.panBy(-5); return; }
    if (e.key === '+' || e.key === '=') { engine.zoomBy(1.2); return; }
    if (e.key === '-') { engine.zoomBy(1 / 1.2); return; }
    if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey) { $('quickAdd').focus(); }
  });

  renderToolbar(); applyBottom(); showTab(settings.tab === 'capture' ? 'tape' : settings.tab);
  if (settings.rightPanel !== 'watchlist') { const target = settings.rightPanel; settings.rightPanel = 'watchlist'; showRightPanel(target); }
  engine.setChartType(settings.chartType); engine.setDrawings(drawingsStore[ticker()] || []);
  refreshCaptureControls(); renderAlerts(); render();
}());
