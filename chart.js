/* Canvas charting engine for round-based OHLC bars: panes, crosshair, pan/zoom,
   linear/log scales, overlays, oscillators and drawing tools. No dependencies. */
(function (root) {
  'use strict';

  const THEMES = {
    dark: { bg: '#131722', grid: 'rgba(42,46,57,0.55)', text: '#b2b5be', border: '#2a2e39', crosshair: '#9598a1', crossBg: '#363a45', crossText: '#ffffff', up: '#089981', down: '#f23645', accent: '#2962ff', watermark: 'rgba(178,181,190,0.07)', blue: '#42a5ff', purple: '#a875ff', pink: '#ff5fa2', zoneAlpha: 0.05, volAlpha: 0.45 },
    light: { bg: '#ffffff', grid: 'rgba(42,46,57,0.07)', text: '#131722', border: '#e0e3eb', crosshair: '#9598a1', crossBg: '#131722', crossText: '#ffffff', up: '#089981', down: '#f23645', accent: '#2962ff', watermark: 'rgba(19,23,34,0.06)', blue: '#2196f3', purple: '#8e5cf7', pink: '#e91e63', zoneAlpha: 0.06, volAlpha: 0.4 }
  };
  const AXIS_W = 70, TIME_H = 28, PANE_PAD = 8, FONT = '11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  const DRAW_TOOLS = ['trend', 'ray', 'hline', 'vline', 'rect', 'fib', 'text', 'measure'];
  const TWO_POINT = ['trend', 'ray', 'rect', 'fib', 'measure'];

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function alpha(hex, a) {
    if (hex.startsWith('rgba')) return hex;
    const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function niceStep(range, count) {
    const raw = range / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw)), norm = raw / mag;
    return (norm < 1.5 ? 1 : norm < 2.5 ? 2 : norm < 3.5 ? 2.5 : norm < 7.5 ? 5 : 10) * mag;
  }
  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
    const t = len ? clamp(((px - x1) * dx + (py - y1) * dy) / len, 0, 1) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  class ChartEngine {
    constructor(el, options) {
      const opts = options || {};
      this.el = el; el.classList.add('ce-root');
      this.canvas = document.createElement('canvas'); this.canvas.className = 'ce-canvas'; el.appendChild(this.canvas);
      this.legendLayer = document.createElement('div'); this.legendLayer.className = 'ce-legends'; el.appendChild(this.legendLayer);
      this.ctx = this.canvas.getContext('2d');
      this.theme = THEMES[opts.theme || 'dark'];
      this.data = { bars: [], overlays: [], panes: [], roundsPerBar: 1, format: v => v.toFixed(2) };
      this.chartType = 'candles'; this.log = false; this.autoScale = true; this.manualRange = null;
      this.barSpacing = 9; this.rightOffset = 6; this.rightEdge = null; this.following = true;
      this.crosshair = null; this.hoverIndex = null; this.paneRatios = {};
      this.tool = 'cursor'; this.magnet = false; this.drawings = []; this.pending = null; this.selected = null; this.measure = null; this.hideDrawings = false;
      this.replayPick = false; this.drag = null; this.callbacks = opts.callbacks || {};
      this.width = 0; this.height = 0; this.panes = []; this.legendKey = '';
      this._bind();
      this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(el);
      this.resize();
    }

    /* ---------- public API ---------- */
    setTheme(name) { this.theme = THEMES[name] || THEMES.dark; this.legendKey = ''; this.render(); }
    setData(data) {
      const prevLen = this.data.bars.length, prevN = this.data.roundsPerBar, prevTicker = this.data.ticker;
      this.data = Object.assign({ overlays: [], panes: [], roundsPerBar: 1, format: v => v.toFixed(2) }, data);
      const n = this.data.bars.length;
      if (this.rightEdge === null || prevN !== this.data.roundsPerBar || prevTicker !== this.data.ticker || (prevLen === 0 && n > 0)) { this.barSpacing = n && (n + this.rightOffset) * 9 < this.plotW ? clamp(this.plotW / (n + this.rightOffset), 2, 24) : 9; this.rightEdge = n - 1 + this.rightOffset; this.following = true; if (prevTicker !== this.data.ticker) this.manualRange = null; }
      else if (this.following || this.rightEdge >= prevLen - 1) this.rightEdge += n - prevLen;
      if (!this.data.allowLog) this.log = false;
      this.legendKey = '';
      this.render();
    }
    setChartType(type) { this.chartType = type; this.render(); }
    setLog(on) { this.log = !!on && !!this.data.allowLog; this.manualRange = null; this.render(); return this.log; }
    setAutoScale(on) { this.autoScale = !!on; if (on) this.manualRange = null; this.render(); }
    setTool(tool) { this.tool = tool; this.pending = null; if (tool !== 'measure') this.measure = null; this.canvas.style.cursor = 'crosshair'; this.render(); }
    setMagnet(on) { this.magnet = !!on; }
    setDrawings(list) { this.drawings = Array.isArray(list) ? list : []; this.selected = null; this.render(); }
    setHideDrawings(on) { this.hideDrawings = !!on; this.render(); }
    setReplayPick(on) { this.replayPick = !!on; this.render(); }
    cancel() { this.pending = null; this.measure = null; this.replayPick = false; this.selected = null; this.render(); }
    deleteSelected() { if (!this.selected) return false; this.drawings = this.drawings.filter(d => d !== this.selected); this.selected = null; this._drawingsChanged(); this.render(); return true; }
    panBy(bars) { this.rightEdge += bars; this._clampEdge(); this.render(); }
    zoomBy(factor) { this._zoomAt(this.plotW, factor); }
    resetView() { const n = this.data.bars.length; this.barSpacing = n && (n + this.rightOffset) * 9 < this.plotW ? clamp(this.plotW / (n + this.rightOffset), 2, 24) : 9; this.rightEdge = this.data.bars.length - 1 + this.rightOffset; this.manualRange = null; this.autoScale = true; this.following = true; this.render(); }
    showLastRounds(rounds) {
      const bars = rounds === Infinity ? this.data.bars.length : Math.ceil(rounds / this.data.roundsPerBar);
      this.barSpacing = clamp(this.plotW / Math.max(5, bars + this.rightOffset), 1, 60);
      this.rightEdge = this.data.bars.length - 1 + this.rightOffset; this.following = true; this.manualRange = null; this.render();
    }
    snapshot() {
      const out = document.createElement('canvas'); out.width = this.canvas.width; out.height = this.canvas.height;
      const c = out.getContext('2d'); c.drawImage(this.canvas, 0, 0);
      const dpr = window.devicePixelRatio || 1; c.scale(dpr, dpr); c.font = '600 13px -apple-system, Roboto, sans-serif'; c.fillStyle = this.theme.text;
      const bar = this.data.bars.at(-1);
      c.fillText(`${this.data.ticker || ''} · ${this.data.intervalLabel || ''}${bar ? `   O ${this.data.format(bar.o)}  H ${this.data.format(bar.h)}  L ${this.data.format(bar.l)}  C ${this.data.format(bar.c)}` : ''}`, 10, 20);
      return out.toDataURL('image/png');
    }

    /* ---------- geometry ---------- */
    resize() {
      const rect = this.el.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      this.width = Math.max(100, rect.width); this.height = Math.max(100, rect.height);
      this.canvas.width = Math.round(this.width * dpr); this.canvas.height = Math.round(this.height * dpr);
      this.canvas.style.width = `${this.width}px`; this.canvas.style.height = `${this.height}px`;
      this.dpr = dpr; this.legendKey = ''; this.render();
    }
    get plotW() { return this.width - AXIS_W; }
    xOf(i) { return this.plotW + (i - this.rightEdge) * this.barSpacing; }
    idxAt(x) { return this.rightEdge + (x - this.plotW) / this.barSpacing; }
    roundToIdx(r) { return r / this.data.roundsPerBar - 0.5; }
    idxToRound(i) { return (i + 0.5) * this.data.roundsPerBar; }
    visibleRange() { const n = this.data.bars.length; return [clamp(Math.floor(this.idxAt(0)), 0, n), clamp(Math.ceil(this.rightEdge) + 1, 0, n)]; }
    _clampEdge() { const n = this.data.bars.length, visible = this.plotW / this.barSpacing; this.rightEdge = clamp(this.rightEdge, Math.min(n - 1, 3), n - 1 + visible * 0.8); this.following = this.rightEdge >= n - 1; }

    layout() {
      const avail = this.height - TIME_H, panes = this.data.panes || [];
      let ratios = panes.map(p => this.paneRatios[p.id] || (panes.length > 2 ? 0.16 : 0.2)), total = ratios.reduce((a, b) => a + b, 0);
      if (total > 0.65) ratios = ratios.map(r => r * 0.65 / total);
      const mainH = avail * (1 - ratios.reduce((a, b) => a + b, 0));
      const list = [{ id: 'main', main: true, top: 0, h: mainH }]; let top = mainH;
      panes.forEach((p, k) => { const h = avail * ratios[k]; list.push(Object.assign({}, p, { top, h })); top += h; });
      this.panes = list;
    }
    paneAt(y) { return this.panes.find(p => y >= p.top && y < p.top + p.h) || null; }
    tf(v) { return this.log ? Math.log(Math.max(1e-9, v)) : v; }
    itf(v) { return this.log ? Math.exp(v) : v; }
    yOf(pane, v) { const t = pane.main ? this.tf(v) : v; return pane.top + PANE_PAD + (pane.max - t) / ((pane.max - pane.min) || 1) * (pane.h - 2 * PANE_PAD); }
    valAt(pane, y) { const t = pane.max - (y - pane.top - PANE_PAD) / (pane.h - 2 * PANE_PAD) * ((pane.max - pane.min) || 1); return pane.main ? this.itf(t) : t; }

    computeRanges() {
      const [a, b] = this.visibleRange(), bars = this.displayBars();
      this.panes.forEach(pane => {
        let lo = Infinity, hi = -Infinity;
        const take = v => { if (v === null || v === undefined || !Number.isFinite(v)) return; const t = pane.main ? this.tf(v) : v; if (t < lo) lo = t; if (t > hi) hi = t; };
        if (pane.main) {
          for (let i = a; i < b; i += 1) { take(bars[i].h); take(bars[i].l); }
          (this.data.overlays || []).forEach(o => { if (o.hidden || o.noScale) return; [o.values, o.upper, o.lower].forEach(arr => { if (arr) for (let i = a; i < b; i += 1) take(arr[i]); }); });
          if (this.manualRange && !this.autoScale) { pane.min = this.manualRange[0]; pane.max = this.manualRange[1]; return; }
        } else {
          if (pane.range) { pane.min = pane.range[0]; pane.max = pane.range[1]; return; }
          (pane.series || []).forEach(s => { for (let i = a; i < b; i += 1) take(s.values[i]); if (s.kind === 'hist') take(0); });
          (pane.levels || []).forEach(l => take(l.v));
        }
        if (!Number.isFinite(lo)) { lo = pane.main ? this.tf(1) : 0; hi = pane.main ? this.tf(2) : 1; }
        if (hi - lo < 1e-9) { hi += pane.main && this.log ? 0.05 : Math.max(0.5, Math.abs(hi) * 0.05); lo -= pane.main && this.log ? 0.05 : Math.max(0.5, Math.abs(lo) * 0.05); }
        const pad = (hi - lo) * (pane.main ? 0.08 : 0.06); pane.min = lo - pad; pane.max = hi + pad;
        if (pane.main && this.data.volume) pane.min -= (pane.max - pane.min) * 0.12;
      });
    }

    displayBars() {
      if (this.chartType !== 'heikin') return this.data.bars;
      if (this._haSource !== this.data.bars) { this._haSource = this.data.bars; this._ha = root.AviatorSeries.heikinAshi(this.data.bars); }
      return this._ha;
    }

    /* ---------- rendering ---------- */
    render() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = null; this.draw(); }); }
    draw() {
      const ctx = this.ctx, T = this.theme, W = this.width, H = this.height;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H); ctx.font = FONT; ctx.textBaseline = 'middle';
      this.layout();
      if (!this.data.bars.length) { this._drawEmpty(); this._updateLegends(); return; }
      if (this.rightEdge === null) this.rightEdge = this.data.bars.length - 1 + this.rightOffset;
      this.computeRanges();
      const [a, b] = this.visibleRange(), timeTicks = this._timeTicks(a, b);
      this.panes.forEach(pane => {
        ctx.save(); ctx.beginPath(); ctx.rect(0, pane.top, this.plotW, pane.h); ctx.clip();
        pane.ticks = this._priceTicks(pane);
        ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.beginPath();
        pane.ticks.forEach(t => { const y = Math.round(this.yOf(pane, t)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); });
        timeTicks.forEach(i => { const x = Math.round(this.xOf(i)) + 0.5; ctx.moveTo(x, pane.top); ctx.lineTo(x, pane.top + pane.h); });
        ctx.stroke();
        if (pane.main) this._drawMain(pane, a, b); else this._drawPane(pane, a, b);
        ctx.restore();
      });
      this._drawReplayShade();
      this._drawAxes(timeTicks);
      if (!this.hideDrawings) this._drawDrawings();
      this._drawCrosshair();
      this._updateLegends();
    }

    _drawEmpty() {
      const ctx = this.ctx; ctx.fillStyle = this.theme.watermark; ctx.font = '600 44px -apple-system, Roboto, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.data.ticker || 'AVTR:MULT', this.width / 2, this.height / 2 - 20);
      ctx.font = '14px -apple-system, Roboto, sans-serif'; ctx.fillStyle = this.theme.text;
      ctx.fillText('No rounds yet — type a multiplier in “Add round”, paste history in the Data tab, or load the demo.', this.width / 2, this.height / 2 + 24);
      ctx.textAlign = 'left';
    }

    _drawMain(pane, a, b) {
      const ctx = this.ctx, T = this.theme, bars = this.displayBars(), bs = this.barSpacing, d = this.data;
      ctx.fillStyle = T.watermark; ctx.font = `600 ${clamp(Math.round(pane.h / 7), 24, 64)}px -apple-system, Roboto, sans-serif`; ctx.textAlign = 'center';
      ctx.fillText(`${d.ticker || ''}, ${d.intervalLabel || ''}`, this.plotW / 2, pane.top + pane.h / 2); ctx.textAlign = 'left'; ctx.font = FONT;
      if (d.zones) {
        d.zones.forEach(z => { const y1 = this.yOf(pane, z.to === Infinity ? this.itf(pane.max) * 10 : z.to), y2 = this.yOf(pane, z.from); ctx.fillStyle = alpha(T[z.color] || z.color, T.zoneAlpha); ctx.fillRect(0, Math.min(y1, y2), this.plotW, Math.abs(y2 - y1)); });
        d.zones.forEach(z => { if (z.from <= 1) return; const y = Math.round(this.yOf(pane, z.from)) + 0.5; ctx.strokeStyle = alpha(T[z.color] || z.color, 0.35); ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); ctx.setLineDash([]); });
      }
      if (d.volume) this._drawVolume(pane, a, b);
      (d.overlays || []).forEach(o => { if (!o.hidden && o.kind === 'band') this._drawBand(pane, o, a, b); });
      const colorOf = (bar, i) => {
        if (d.colorMode === 'category') { const k = bar.c >= 10 ? 'pink' : bar.c >= 2 ? 'purple' : 'blue'; return T[k]; }
        return bar.c >= bar.o ? T.up : T.down;
      };
      const type = this.chartType;
      if (type === 'line' || type === 'area' || type === 'baseline') {
        const pts = []; for (let i = Math.max(0, a - 1); i < Math.min(bars.length, b + 1); i += 1) pts.push([this.xOf(i), this.yOf(pane, bars[i].c)]);
        if (type === 'area' && pts.length) {
          const g = ctx.createLinearGradient(0, pane.top, 0, pane.top + pane.h); g.addColorStop(0, alpha(T.accent, 0.35)); g.addColorStop(1, alpha(T.accent, 0));
          ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(pts[0][0], pane.top + pane.h); pts.forEach(p => ctx.lineTo(p[0], p[1])); ctx.lineTo(pts.at(-1)[0], pane.top + pane.h); ctx.fill();
        }
        if (type === 'baseline' && pts.length) {
          const by = this.yOf(pane, d.baseline === undefined ? 0 : d.baseline);
          [[pane.top, by, T.up], [by, pane.top + pane.h, T.down]].forEach(([y0, y1, col]) => {
            ctx.save(); ctx.beginPath(); ctx.rect(0, y0, this.plotW, y1 - y0); ctx.clip();
            ctx.fillStyle = alpha(col, 0.18); ctx.beginPath(); ctx.moveTo(pts[0][0], by); pts.forEach(p => ctx.lineTo(p[0], p[1])); ctx.lineTo(pts.at(-1)[0], by); ctx.fill();
            ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); pts.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); ctx.restore();
          });
          ctx.strokeStyle = alpha(T.text, 0.4); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, by); ctx.lineTo(this.plotW, by); ctx.stroke(); ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = T.accent; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath(); pts.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
          if (d.colorMode === 'category' && bs >= 4) for (let i = a; i < b; i += 1) { ctx.fillStyle = colorOf(bars[i], i); ctx.beginPath(); ctx.arc(this.xOf(i), this.yOf(pane, bars[i].c), Math.min(3.5, bs / 3), 0, Math.PI * 2); ctx.fill(); }
        }
      } else {
        const body = Math.max(1, Math.floor(bs * 0.72)), half = body / 2;
        for (let i = a; i < b; i += 1) {
          const bar = bars[i], x = Math.round(this.xOf(i)), col = colorOf(bar, i);
          const yo = this.yOf(pane, bar.o), yc = this.yOf(pane, bar.c), yh = this.yOf(pane, bar.h), yl = this.yOf(pane, bar.l);
          ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
          if (type === 'bars') {
            ctx.beginPath(); ctx.moveTo(x + 0.5, yh); ctx.lineTo(x + 0.5, yl); ctx.moveTo(x - half, Math.round(yo) + 0.5); ctx.lineTo(x + 0.5, Math.round(yo) + 0.5); ctx.moveTo(x + 0.5, Math.round(yc) + 0.5); ctx.lineTo(x + half + 1, Math.round(yc) + 0.5); ctx.stroke();
            continue;
          }
          const top = Math.min(yo, yc), h = Math.max(1, Math.abs(yc - yo));
          ctx.beginPath(); ctx.moveTo(x + 0.5, yh); ctx.lineTo(x + 0.5, top); ctx.moveTo(x + 0.5, top + h); ctx.lineTo(x + 0.5, yl); ctx.stroke();
          const hollow = type === 'hollow' && bar.c >= bar.o;
          if (hollow && body > 2) { ctx.strokeRect(x - Math.floor(half) + 0.5, Math.round(top) + 0.5, body - 1, Math.max(1, Math.round(h) - 1)); }
          else ctx.fillRect(x - Math.floor(half), Math.round(top), body, Math.max(1, Math.round(h)));
        }
      }
      (d.overlays || []).forEach(o => { if (o.hidden) return; if (o.kind === 'line') this._drawLine(pane, o.values, o.color, o.width || 1.5, a, b); if (o.kind === 'band') { this._drawLine(pane, o.upper, o.color, 1, a, b); this._drawLine(pane, o.lower, o.color, 1, a, b); if (o.mid) this._drawLine(pane, o.mid, o.midColor || o.color, 1, a, b); } });
      (d.overlays || []).forEach(o => { if (!o.hidden && o.kind === 'markers') this._drawMarkers(pane, o, a, b); });
      const last = bars.at(-1);
      if (last) { const y = Math.round(this.yOf(pane, last.c)) + 0.5; ctx.strokeStyle = colorOf(last, bars.length - 1); ctx.setLineDash([1, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); ctx.setLineDash([]); }
    }

    _drawVolume(pane, a, b) {
      const ctx = this.ctx, T = this.theme, stacks = this.data.volume, h = pane.h * 0.16, base = pane.top + pane.h - 2;
      let max = 1; for (let i = a; i < b; i += 1) if (stacks[i]) max = Math.max(max, stacks[i].reduce((s, x) => s + x.v, 0));
      const w = Math.max(1, Math.floor(this.barSpacing * 0.72));
      for (let i = a; i < b; i += 1) {
        let y = base; const x = Math.round(this.xOf(i)) - Math.floor(w / 2);
        (stacks[i] || []).forEach(part => { const ph = part.v / max * h; if (ph <= 0) return; ctx.fillStyle = alpha(T[part.color] || part.color, T.volAlpha); ctx.fillRect(x, y - ph, w, ph); y -= ph; });
      }
    }
    _drawLine(pane, values, color, width, a, b) {
      if (!values) return; const ctx = this.ctx; ctx.strokeStyle = this.theme[color] || color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.beginPath(); let started = false;
      for (let i = Math.max(0, a - 1); i < Math.min(values.length, b + 1); i += 1) { const v = values[i]; if (v === null || v === undefined || !Number.isFinite(v)) { started = false; continue; } const x = this.xOf(i), y = this.yOf(pane, v); if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; } }
      ctx.stroke();
    }
    _drawBand(pane, o, a, b) {
      const ctx = this.ctx; ctx.fillStyle = alpha(this.theme[o.color] || o.color, 0.08); ctx.beginPath(); const idx = [];
      for (let i = Math.max(0, a - 1); i < Math.min(o.upper.length, b + 1); i += 1) if (o.upper[i] !== null && o.lower[i] !== null) idx.push(i);
      if (!idx.length) return; idx.forEach((i, k) => { const x = this.xOf(i), y = this.yOf(pane, o.upper[i]); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      idx.slice().reverse().forEach(i => ctx.lineTo(this.xOf(i), this.yOf(pane, o.lower[i]))); ctx.closePath(); ctx.fill();
    }
    _drawMarkers(pane, o, a, b) {
      const ctx = this.ctx, T = this.theme, bars = this.displayBars();
      o.items.forEach(m => {
        if (m.i < a || m.i >= b) return; const x = this.xOf(m.i), col = T[m.color] || m.color, y = this.yOf(pane, bars[m.i].h) - 8;
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 4, y - 6); ctx.lineTo(x + 4, y - 6); ctx.closePath(); ctx.fill();
        if (m.text && this.barSpacing >= 5) { ctx.font = '600 10px -apple-system, Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(m.text, x, y - 13); ctx.textAlign = 'left'; ctx.font = FONT; }
      });
    }
    _drawPane(pane, a, b) {
      const ctx = this.ctx, T = this.theme;
      (pane.levels || []).forEach(l => { const y = Math.round(this.yOf(pane, l.v)) + 0.5; ctx.strokeStyle = alpha(T[l.color] || l.color || T.text, 0.5); ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); ctx.setLineDash([]); });
      if (pane.fillBetween) { const [lo, hi] = pane.fillBetween; ctx.fillStyle = alpha(T.accent, 0.06); const y1 = this.yOf(pane, hi), y2 = this.yOf(pane, lo); ctx.fillRect(0, y1, this.plotW, y2 - y1); }
      (pane.series || []).forEach(s => {
        if (s.kind === 'hist') {
          const w = Math.max(1, Math.floor(this.barSpacing * 0.6)), y0 = this.yOf(pane, 0);
          for (let i = a; i < b; i += 1) { const v = s.values[i]; if (v === null || v === undefined) continue; const y = this.yOf(pane, v); ctx.fillStyle = alpha(T[s.colorOf ? s.colorOf(v, i) : s.color] || s.color, s.alpha || 0.8); ctx.fillRect(Math.round(this.xOf(i)) - Math.floor(w / 2), Math.min(y, y0), w, Math.max(1, Math.abs(y0 - y))); }
        } else if (s.kind === 'stack') {
          const w = Math.max(1, Math.floor(this.barSpacing * 0.72));
          for (let i = a; i < b; i += 1) { let acc = 0; (s.values[i] || []).forEach(part => { const y1 = this.yOf(pane, acc + part.v), y2 = this.yOf(pane, acc); ctx.fillStyle = alpha(T[part.color] || part.color, 0.75); ctx.fillRect(Math.round(this.xOf(i)) - Math.floor(w / 2), y1, w, y2 - y1); acc += part.v; }); }
        } else this._drawLine(pane, s.values, s.color, s.width || 1.5, a, b);
      });
    }

    _drawReplayShade() {
      if (!this.replayPick || !this.crosshair) return; const ctx = this.ctx, x = this.crosshair.x;
      ctx.fillStyle = alpha(this.theme.accent, 0.08); ctx.fillRect(x, 0, this.plotW - x, this.height - TIME_H);
      ctx.strokeStyle = this.theme.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.height - TIME_H); ctx.stroke(); ctx.lineWidth = 1;
    }

    _priceTicks(pane) {
      const ticks = [], px = pane.h - 2 * PANE_PAD;
      if (pane.main && this.log) {
        const lo = Math.exp(pane.min), hi = Math.exp(pane.max), mant = [1, 1.1, 1.2, 1.3, 1.5, 1.7, 2, 2.5, 3, 4, 5, 6, 7, 8];
        const cands = []; for (let e = Math.floor(Math.log10(Math.max(1e-6, lo))) - 1; e <= Math.ceil(Math.log10(hi)); e += 1) mant.forEach(m => { const v = m * 10 ** e; if (v >= lo && v <= hi) cands.push(v); });
        let lastY = Infinity; cands.filter(v => this.data.minTick === undefined || v >= this.data.minTick).forEach(v => { const y = this.yOf(pane, v); if (lastY - y >= 28) { ticks.push(v); lastY = y; } });
        return ticks;
      }
      const step = niceStep(pane.max - pane.min, Math.max(2, px / (pane.main ? 46 : 30)));
      for (let v = Math.ceil(pane.min / step) * step; v <= pane.max; v += step) if (!pane.main || this.data.minTick === undefined || v >= this.data.minTick) ticks.push(Number(v.toFixed(10)));
      return ticks;
    }
    _timeTicks(a, b) {
      const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
      const k = steps.find(s => s * this.barSpacing >= 90) || 10000, out = [];
      for (let i = Math.ceil(a / k) * k; i < b; i += k) out.push(i);
      return out;
    }

    _axisLabel(text, y, bg, fg) {
      const ctx = this.ctx; ctx.fillStyle = bg; ctx.fillRect(this.plotW, y - 9, AXIS_W, 18); ctx.fillStyle = fg || '#fff'; ctx.fillText(text, this.plotW + 7, y);
    }
    _drawAxes(timeTicks) {
      const ctx = this.ctx, T = this.theme, W = this.width, H = this.height;
      ctx.fillStyle = T.bg; ctx.fillRect(this.plotW, 0, AXIS_W, H); ctx.fillRect(0, H - TIME_H, W, TIME_H);
      ctx.strokeStyle = T.border; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(this.plotW + 0.5, 0); ctx.lineTo(this.plotW + 0.5, H); ctx.moveTo(0, H - TIME_H + 0.5); ctx.lineTo(W, H - TIME_H + 0.5);
      this.panes.slice(1).forEach(p => { ctx.moveTo(0, Math.round(p.top) + 0.5); ctx.lineTo(W, Math.round(p.top) + 0.5); }); ctx.stroke();
      ctx.font = FONT; ctx.fillStyle = T.text;
      this.panes.forEach(pane => {
        const fmt = pane.main ? this.data.format : (pane.format || (v => Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2)));
        ctx.fillStyle = T.text; pane.ticks.forEach(t => { const y = this.yOf(pane, t); if (y < pane.top + 6 || y > pane.top + pane.h - 6) return; ctx.fillText(fmt(t), this.plotW + 7, y); });
        if (pane.main) {
          const bars = this.displayBars(), last = bars.at(-1), d = this.data;
          (this.hideDrawings ? [] : this.drawings).filter(dr => dr.type === 'hline').forEach(dr => { const y = this.yOf(pane, dr.points[0].v); if (y > pane.top && y < pane.top + pane.h) this._axisLabel(fmt(dr.points[0].v), y, dr.color || T.accent); });
          if (last) { const col = d.colorMode === 'category' ? T[last.c >= 10 ? 'pink' : last.c >= 2 ? 'purple' : 'blue'] : last.c >= last.o ? T.up : T.down; this._axisLabel(fmt(last.c), clamp(this.yOf(pane, last.c), pane.top + 9, pane.top + pane.h - 9), col); }
        } else {
          (pane.series || []).forEach(s => { if (s.kind === 'stack') return; const v = s.values.at(-1); if (v === null || v === undefined) return; const col = T[s.colorOf ? s.colorOf(v) : s.color] || s.color; this._axisLabel(fmt(v), clamp(this.yOf(pane, v), pane.top + 9, pane.top + pane.h - 9), col); });
        }
      });
      const bars = this.data.bars; ctx.fillStyle = T.text; ctx.textAlign = 'center';
      timeTicks.forEach(i => { if (!bars[i]) return; const x = this.xOf(i); if (x < 20 || x > this.plotW - 20) return; ctx.fillText(`#${bars[i].start + 1}`, x, H - TIME_H / 2); });
      ctx.textAlign = 'left';
    }

    _drawCrosshair() {
      const ch = this.crosshair; if (!ch || this.drag && this.drag.kind === 'pan') return;
      const ctx = this.ctx, T = this.theme, H = this.height, bars = this.data.bars;
      if (ch.x > this.plotW || ch.y > H - TIME_H) return;
      const i = clamp(Math.round(this.idxAt(ch.x)), 0, bars.length - 1), x = Math.round(this.xOf(i)) + 0.5, y = Math.round(ch.y) + 0.5;
      ctx.strokeStyle = T.crosshair; ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H - TIME_H); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); ctx.setLineDash([]);
      const pane = this.paneAt(ch.y);
      if (pane) { const v = this.valAt(pane, ch.snapY !== undefined ? ch.snapY : ch.y), fmt = pane.main ? this.data.format : (pane.format || (n => n.toFixed(2))); this._axisLabel(fmt(v), y, T.crossBg, T.crossText); }
      const bar = bars[i];
      if (bar) {
        let label = bar.n > 1 ? `#${bar.start + 1} – #${bar.end + 1}` : `Round #${bar.start + 1}`;
        if (bar.t) { const dt = new Date(bar.t); if (!Number.isNaN(dt.getTime())) label += `  ${dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })} ${dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`; }
        const w = ctx.measureText(label).width + 16; ctx.fillStyle = T.crossBg; ctx.fillRect(clamp(x - w / 2, 0, this.plotW - w), H - TIME_H + 1, w, TIME_H - 2); ctx.fillStyle = T.crossText; ctx.textAlign = 'center'; ctx.fillText(label, clamp(x, w / 2, this.plotW - w / 2), H - TIME_H / 2); ctx.textAlign = 'left';
      }
    }

    /* ---------- drawings ---------- */
    _pt(p) { const main = this.panes[0]; return [this.xOf(this.roundToIdx(p.r)), this.yOf(main, p.v)]; }
    _drawDrawings() {
      const ctx = this.ctx, T = this.theme, main = this.panes[0]; if (!main) return;
      const list = this.drawings.slice(); if (this.pending && this.pending.points.length) list.push(Object.assign({ preview: true }, this.pending)); if (this.measure) list.push(this.measure);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, this.plotW, this.height - TIME_H); ctx.clip();
      list.forEach(dr => {
        const col = dr.color || T.accent, sel = dr === this.selected, pts = dr.points.map(p => this._pt(p));
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = sel ? 2 : 1.5; ctx.font = FONT;
        if (dr.type === 'hline') { const y = pts[0][1]; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.plotW, y); ctx.stroke(); }
        else if (dr.type === 'vline') { const x = pts[0][0]; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.height - TIME_H); ctx.stroke(); }
        else if (dr.type === 'text') { ctx.font = '600 13px -apple-system, Roboto, sans-serif'; ctx.fillText(dr.text || 'Text', pts[0][0], pts[0][1]); if (sel) { const w = ctx.measureText(dr.text || 'Text').width; ctx.strokeRect(pts[0][0] - 3, pts[0][1] - 10, w + 6, 20); } }
        else if (pts.length >= 2) {
          const [[x1, y1], [x2, y2]] = pts;
          if (dr.type === 'trend') { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
          if (dr.type === 'ray') { const dx = x2 - x1, dy = y2 - y1, k = dx === 0 ? 0 : (this.plotW * 2) / Math.abs(dx); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 + dx * Math.max(1, k), y1 + dy * Math.max(1, k)); ctx.stroke(); }
          if (dr.type === 'rect') { ctx.fillStyle = alpha(col, 0.12); ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); }
          if (dr.type === 'fib') {
            const levels = [[0, '#787b86'], [0.236, '#f23645'], [0.382, '#ff9800'], [0.5, '#4caf50'], [0.618, '#089981'], [0.786, '#00bcd4'], [1, '#787b86']];
            const v1 = dr.points[0].v, v2 = dr.points[1].v, left = Math.min(x1, x2), right = Math.max(x1, x2);
            levels.forEach(([lv, c], k) => {
              const v = v2 + (v1 - v2) * lv, y = this.yOf(main, v);
              if (k < levels.length - 1) { const yn = this.yOf(main, v2 + (v1 - v2) * levels[k + 1][0]); ctx.fillStyle = alpha(c, 0.08); ctx.fillRect(left, Math.min(y, yn), right - left, Math.abs(yn - y)); }
              ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke(); ctx.fillStyle = c; ctx.fillText(`${lv} (${this.data.format(v)})`, left + 4, y - 7);
            });
            ctx.strokeStyle = alpha(col, 0.5); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
          }
          if (dr.type === 'measure') {
            const up = dr.points[1].v >= dr.points[0].v, c = up ? T.accent : T.down;
            ctx.fillStyle = alpha(c, 0.15); ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
            ctx.strokeStyle = c; ctx.beginPath(); const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; ctx.moveTo(mx, y1); ctx.lineTo(mx, y2); ctx.moveTo(x1, my); ctx.lineTo(x2, my); ctx.stroke();
            const dv = dr.points[1].v - dr.points[0].v, pct = dr.points[0].v ? dv / Math.abs(dr.points[0].v) * 100 : 0, rounds = Math.round(dr.points[1].r - dr.points[0].r), bars = Math.round(rounds / this.data.roundsPerBar);
            const lines = [`${dv >= 0 ? '+' : ''}${this.data.format(dv).replace(/^\+/, '')} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, `${bars} bars · ${Math.abs(rounds)} rounds`];
            const bw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 16, bx = clamp(mx - bw / 2, 0, this.plotW - bw), by = up ? Math.min(y1, y2) - 42 : Math.max(y1, y2) + 4;
            ctx.fillStyle = c; ctx.fillRect(bx, by, bw, 38); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; lines.forEach((l, k) => ctx.fillText(l, bx + bw / 2, by + 11 + k * 16)); ctx.textAlign = 'left';
          }
        }
        if (sel || dr.preview) pts.forEach(([x, y]) => { ctx.fillStyle = T.bg; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
      });
      ctx.restore();
    }
    _hitDrawing(x, y) {
      if (this.hideDrawings) return null;
      for (let k = this.drawings.length - 1; k >= 0; k -= 1) {
        const dr = this.drawings[k], pts = dr.points.map(p => this._pt(p));
        if (dr.type === 'hline' && Math.abs(y - pts[0][1]) < 6) return dr;
        if (dr.type === 'vline' && Math.abs(x - pts[0][0]) < 6) return dr;
        if (dr.type === 'text' && x >= pts[0][0] - 4 && x <= pts[0][0] + 120 && Math.abs(y - pts[0][1]) < 12) return dr;
        if (pts.length < 2) continue;
        const [[x1, y1], [x2, y2]] = pts;
        if ((dr.type === 'trend') && distToSegment(x, y, x1, y1, x2, y2) < 6) return dr;
        if (dr.type === 'ray' && distToSegment(x, y, x1, y1, x1 + (x2 - x1) * 50, y1 + (y2 - y1) * 50) < 6) return dr;
        if ((dr.type === 'rect' || dr.type === 'fib') && x >= Math.min(x1, x2) - 4 && x <= Math.max(x1, x2) + 4 && y >= Math.min(y1, y2) - 4 && y <= Math.max(y1, y2) + 4) return dr;
      }
      return null;
    }
    _pointAt(x, y) {
      const main = this.panes[0]; let v = this.valAt(main, y); const r = this.idxToRound(this.idxAt(x));
      if (this.magnet) { const bars = this.displayBars(), bar = bars[clamp(Math.round(this.idxAt(x)), 0, bars.length - 1)]; if (bar) { const best = [bar.o, bar.h, bar.l, bar.c].reduce((m, c) => Math.abs(this.yOf(main, c) - y) < Math.abs(this.yOf(main, m) - y) ? c : m); v = best; } }
      const snapIdx = Math.round(this.idxAt(x));
      return { r: this.magnet ? this.idxToRound(snapIdx) : r, v };
    }
    _drawingsChanged() { if (this.callbacks.onDrawingsChange) this.callbacks.onDrawingsChange(this.drawings); }
    _finishDrawing(dr) { this.drawings.push(dr); this.pending = null; this._drawingsChanged(); if (this.callbacks.onToolDone) this.callbacks.onToolDone(dr); }

    /* ---------- legends (HTML overlay) ---------- */
    _updateLegends() {
      const key = this.panes.map(p => `${p.id}:${Math.round(p.top)}`).join('|') + '|' + (this.data.overlays || []).map(o => o.id + (o.hidden ? 'h' : '')).join(',') + this.data.ticker + this.data.intervalLabel;
      const i = this.hoverIndex === null ? this.data.bars.length - 1 : this.hoverIndex;
      if (key !== this.legendKey) { this.legendKey = key; this._buildLegends(); }
      if (this.callbacks.legendValues) this.callbacks.legendValues(i, this.legendLayer);
    }
    _buildLegends() {
      const layer = this.legendLayer; layer.innerHTML = '';
      if (this.callbacks.buildLegends) this.callbacks.buildLegends(layer, this.panes);
    }

    /* ---------- events ---------- */
    _local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    _zoomAt(x, factor) {
      const i0 = this.idxAt(x); this.barSpacing = clamp(this.barSpacing * factor, 1, 60); this.rightEdge = i0 - (x - this.plotW) / this.barSpacing; this._clampEdge(); this.render();
    }
    _separatorAt(y) { for (let k = 1; k < this.panes.length; k += 1) if (Math.abs(y - this.panes[k].top) < 4) return k; return -1; }
    _bind() {
      const c = this.canvas;
      c.addEventListener('pointerdown', e => this._down(e));
      c.addEventListener('pointermove', e => this._move(e));
      c.addEventListener('pointerup', e => this._up(e));
      c.addEventListener('pointerleave', () => { if (!this.drag) { this.crosshair = null; this.hoverIndex = null; if (this.callbacks.onCrosshair) this.callbacks.onCrosshair(null); this.render(); } });
      c.addEventListener('wheel', e => {
        e.preventDefault(); const { x } = this._local(e);
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) { this.rightEdge += (e.deltaX || e.deltaY) / this.barSpacing; this._clampEdge(); this.render(); return; }
        this._zoomAt(Math.min(x, this.plotW), e.deltaY < 0 ? 1.12 : 1 / 1.12);
      }, { passive: false });
      c.addEventListener('dblclick', e => { const { x, y } = this._local(e); if (x > this.plotW) { this.setAutoScale(true); if (this.callbacks.onAutoScale) this.callbacks.onAutoScale(true); } else if (y > this.height - TIME_H) this.resetView(); else { const hit = this._hitDrawing(x, y); if (hit && hit.type === 'text' && this.callbacks.onEditText) this.callbacks.onEditText(hit); } });
      c.addEventListener('contextmenu', e => { e.preventDefault(); this.cancel(); if (this.callbacks.onToolDone) this.callbacks.onToolDone(null); });
    }
    _down(e) {
      if (e.button !== 0) return; const { x, y } = this._local(e); this.canvas.setPointerCapture(e.pointerId);
      const sep = this._separatorAt(y);
      if (sep > 0 && x < this.plotW) { this.drag = { kind: 'sep', k: sep, y0: y, top0: this.panes[sep].top, h0: this.panes[sep].h }; return; }
      if (x > this.plotW && y < this.height - TIME_H) { const pane = this.paneAt(y); if (pane && pane.main) { this.drag = { kind: 'price', y0: y, min: pane.min, max: pane.max }; this.autoScale = false; if (this.callbacks.onAutoScale) this.callbacks.onAutoScale(false); } return; }
      if (y > this.height - TIME_H) { this.drag = { kind: 'time', x0: x, bs: this.barSpacing }; return; }
      if (!this.data.bars.length) return;
      if (this.replayPick) { const i = clamp(Math.round(this.idxAt(x)), 0, this.data.bars.length - 1); this.replayPick = false; if (this.callbacks.onReplayPick) this.callbacks.onReplayPick(this.data.bars[i]); this.render(); return; }
      const inMain = this.panes[0] && y < this.panes[0].top + this.panes[0].h;
      if (DRAW_TOOLS.includes(this.tool) && inMain) {
        const p = this._pointAt(x, y);
        if (this.tool === 'hline' || this.tool === 'vline') { this._finishDrawing({ type: this.tool, points: [p] }); return; }
        if (this.tool === 'text') { const text = this.callbacks.promptText ? this.callbacks.promptText('') : 'Text'; if (text) this._finishDrawing({ type: 'text', points: [p], text }); else if (this.callbacks.onToolDone) this.callbacks.onToolDone(null); return; }
        if (this.tool === 'measure') { if (this.measure && this.measure.points.length === 2 && !this.measure.live) { this.measure = null; } if (!this.measure) this.measure = { type: 'measure', points: [p, p], live: true }; else { this.measure.points[1] = p; this.measure.live = false; } this.render(); return; }
        if (!this.pending) { this.pending = { type: this.tool, points: [p, p], startX: x, startY: y }; }
        else { this.pending.points[1] = p; const dr = { type: this.pending.type, points: this.pending.points }; this._finishDrawing(dr); }
        this.render(); return;
      }
      const hit = this._hitDrawing(x, y);
      this.selected = hit; if (this.callbacks.onSelect) this.callbacks.onSelect(hit);
      if (hit) { this.drag = { kind: 'move', dr: hit, start: this._pointAt(x, y), orig: hit.points.map(p => Object.assign({}, p)) }; this.render(); return; }
      this.drag = { kind: 'pan', x0: x, y0: y, edge: this.rightEdge, min: this.panes[0].min, max: this.panes[0].max }; this.canvas.style.cursor = 'grabbing'; this.render();
    }
    _move(e) {
      const { x, y } = this._local(e), d = this.drag;
      if (d && d.kind === 'pan') {
        this.rightEdge = d.edge - (x - d.x0) / this.barSpacing; this._clampEdge();
        if (!this.autoScale) { const main = this.panes[0], dv = (y - d.y0) / (main.h - 2 * PANE_PAD) * (d.max - d.min); this.manualRange = [d.min + dv, d.max + dv]; }
        this.render(); return;
      }
      if (d && d.kind === 'price') { const f = Math.exp((y - d.y0) / 150), mid = (d.min + d.max) / 2, half = (d.max - d.min) / 2 * f; this.manualRange = [mid - half, mid + half]; this.render(); return; }
      if (d && d.kind === 'time') { this.barSpacing = clamp(d.bs * Math.exp((x - d.x0) / 200), 1, 60); this._clampEdge(); this.render(); return; }
      if (d && d.kind === 'sep') {
        const avail = this.height - TIME_H, pane = this.panes[d.k], ny = clamp(y, this.panes[d.k - 1].top + 40, pane.top + pane.h - 30), nh = d.h0 + (d.top0 - ny);
        this.paneRatios[pane.id] = clamp(nh / avail, 0.06, 0.6);
        if (this.panes[d.k - 1].main === undefined) { const prev = this.panes[d.k - 1]; this.paneRatios[prev.id] = clamp((prev.h - (ny - pane.top)) / avail, 0.06, 0.6); }
        this.legendKey = ''; this.render(); return;
      }
      if (d && d.kind === 'move') { const p = this._pointAt(x, y), dr = p.r - d.start.r, dv = p.v - d.start.v; d.dr.points = d.orig.map(o => ({ r: o.r + dr, v: o.v + dv })); d.moved = true; this.render(); return; }
      if (this.pending) this.pending.points[1] = this._pointAt(x, y);
      if (this.measure && this.measure.live) this.measure.points[1] = this._pointAt(x, y);
      this.crosshair = { x, y };
      if (this.magnet && DRAW_TOOLS.includes(this.tool) && this.panes[0] && y < this.panes[0].h) { const p = this._pointAt(x, y); this.crosshair.snapY = this.yOf(this.panes[0], p.v); this.crosshair.y = this.crosshair.snapY; }
      const n = this.data.bars.length; this.hoverIndex = n ? clamp(Math.round(this.idxAt(Math.min(x, this.plotW))), 0, n - 1) : null;
      if (this.callbacks.onCrosshair) this.callbacks.onCrosshair(this.hoverIndex);
      let cursor = 'crosshair';
      if (x > this.plotW) cursor = 'ns-resize'; else if (y > this.height - TIME_H) cursor = 'ew-resize'; else if (this._separatorAt(y) > 0) cursor = 'row-resize'; else if (this.tool === 'cursor' && this._hitDrawing(x, y)) cursor = 'pointer';
      this.canvas.style.cursor = cursor; this.render();
    }
    _up(e) {
      const d = this.drag; this.drag = null; this.canvas.style.cursor = 'crosshair';
      if (d && d.kind === 'move' && d.moved) this._drawingsChanged();
      if (this.pending) { const { x, y } = this._local(e); if (Math.hypot(x - this.pending.startX, y - this.pending.startY) > 8) { this.pending.points[1] = this._pointAt(x, y); this._finishDrawing({ type: this.pending.type, points: this.pending.points }); } }
      if (this.measure && this.measure.live) { const { x, y } = this._local(e); const s = this._pt(this.measure.points[0]); if (Math.hypot(x - s[0], y - s[1]) > 8) { this.measure.points[1] = this._pointAt(x, y); this.measure.live = false; } }
      this.render();
    }
  }

  root.ChartEngine = ChartEngine;
  root.ChartEngine.THEMES = THEMES;
}(typeof window !== 'undefined' ? window : globalThis));
