// Chart "Settings" dialog (Symbol / Status line / Scales and lines / Canvas / Trading) and the right-click menus,
// modelled on TradingView. Settings persist in localStorage and are applied to klinecharts styles.
import * as D from './drawings.js';
import { ICONS } from './icons.js';
import { h, popup, closePopup, colorPicker, swatchBtn } from './drawtoolbar.js';

const KEY = 'nq-replay-chart-settings-v1';
export const DEFAULTS = {
  // symbol
  body: true, upBody: '#26a69a', dnBody: '#ef5350',
  border: true, upBorder: '#26a69a', dnBorder: '#ef5350',
  wick: true, upWick: '#26a69a', dnWick: '#ef5350',
  precision: 'default',
  // status line
  stChart: true, stChange: true, stVolume: true, stIndTitles: true, stIndInputs: true, stIndValues: true,
  // scales and lines
  scaleModes: 'hover', placement: 'right', lastMode: 'both', hiLo: 'hidden',
  // canvas
  bgType: 'solid', bg: '', bg2: '#1b2030',
  gridV: true, gridVc: '#1a1e2b', gridH: true, gridHc: '#1a1e2b',
  chColor: '#8a90a2', chStyle: 'dashed', chWidth: 1,
  watermark: false, wmColor: 'rgba(138,144,162,0.12)',
  scText: '#8a90a2', scSize: 12, scLines: '#262a37',
  mTop: 20, mBottom: 10, mRight: 10,
  // trading
  buySell: true, posLines: true,
};

let chart;
let wrap;
let opts;
let S = { ...DEFAULTS };
let dialog = null;
let watermarkEl;
let appliedRight = null;

const load = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; } };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* ignore */ } };

const dashes = { solid: { style: 'solid', dashedValue: [2, 2] }, dashed: { style: 'dashed', dashedValue: [6, 4] }, dotted: { style: 'dashed', dashedValue: [2, 3] } };

// Phones: smaller price-scale text with some room on the right, so the axis is narrower and does not touch the screen edge.
const smallScreen = () => matchMedia('(max-width: 900px)').matches;

export function apply() {
  const small = smallScreen();
  const scaleSize = small ? Math.min(S.scSize, 10) : S.scSize;
  const transparent = 'rgba(0,0,0,0)';
  const legend = (title, value, color) => ({ title: { text: title, color: '#787b86' }, value: { text: value, color } });
  const f2 = (v) => Number(v).toFixed(2);
  chart.setStyles({
    grid: { horizontal: { show: S.gridH, color: S.gridHc }, vertical: { show: S.gridV, color: S.gridVc } },
    candle: {
      type: S.body ? 'candle_solid' : 'candle_stroke',
      bar: {
        upColor: S.upBody, downColor: S.dnBody,
        upBorderColor: S.border ? S.upBorder : S.upBody, downBorderColor: S.border ? S.dnBorder : S.dnBody,
        upWickColor: S.wick ? S.upWick : transparent, downWickColor: S.wick ? S.dnWick : transparent,
      },
      priceMark: {
        last: {
          show: S.lastMode !== 'hidden',
          upColor: S.upBody, downColor: S.dnBody,
          line: { show: S.lastMode === 'both' || S.lastMode === 'line' },
          text: { show: S.lastMode === 'both' || S.lastMode === 'value', size: small ? 10 : 12 },
        },
        high: { show: S.hiLo !== 'hidden' },
        low: { show: S.hiLo !== 'hidden' },
      },
      tooltip: {
        showRule: S.stChart || S.stChange || S.stVolume ? 'always' : 'none',
        custom: ({ prev, current: k }) => {
          const up = k.close >= k.open;
          const col = up ? S.upBody : S.dnBody;
          const out = [];
          if (S.stChart) {
            out.push(legend('O ', f2(k.open), col), legend('H ', f2(k.high), col), legend('L ', f2(k.low), col), legend('C ', f2(k.close), col));
          }
          if (S.stChange && prev) {
            const d = k.close - prev.close;
            out.push(legend('', `${d >= 0 ? '+' : ''}${f2(d)} (${d >= 0 ? '+' : ''}${((d / prev.close) * 100).toFixed(2)}%)`, d >= 0 ? S.upBody : S.dnBody));
          }
          if (S.stVolume) out.push(legend('Vol ', String(k.volume ?? 0), '#787b86'));
          return out;
        },
      },
    },
    indicator: { tooltip: { showRule: S.stIndValues || S.stIndTitles ? 'always' : 'none', showName: S.stIndTitles, showParams: S.stIndInputs } },
    xAxis: { axisLine: { color: S.scLines }, tickLine: { color: S.scLines }, tickText: { color: S.scText, size: scaleSize } },
    yAxis: { position: S.placement === 'left' ? 'left' : 'right', axisLine: { color: S.scLines }, tickLine: { color: S.scLines }, tickText: { color: S.scText, size: scaleSize, marginStart: small ? 3 : 4, marginEnd: small ? 10 : 4 } },
    separator: { color: S.scLines },
    crosshair: {
      horizontal: { line: { color: S.chColor, size: S.chWidth, ...dashes[S.chStyle] }, text: { backgroundColor: '#363a45' } },
      vertical: { line: { color: S.chColor, size: S.chWidth, ...dashes[S.chStyle] }, text: { backgroundColor: '#363a45' } },
    },
  });
  const p = S.precision === 'default' ? 2 : Number(S.precision);
  chart.setPriceVolumePrecision(p, 0);
  chart.setPaneOptions({ id: 'candle_pane', gap: { top: S.mTop / 100, bottom: S.mBottom / 100 } });
  if (appliedRight !== S.mRight) {
    chart.setOffsetRightDistance(S.mRight * chart.getBarSpace());
    appliedRight = S.mRight;
  }
  wrap.style.background = !S.bg ? '' : S.bgType === 'gradient' ? `linear-gradient(${S.bg}, ${S.bg2})` : S.bg;
  watermarkEl.style.display = S.watermark ? 'flex' : 'none';
  watermarkEl.style.color = S.wmColor;
  document.getElementById('chartbar')?.setAttribute('data-scale', S.scaleModes);
  opts.setTradeBox?.(S.buySell);
  opts.setTradeLines?.(S.posLines);
  chart.resize();
}
matchMedia('(max-width: 900px)').addEventListener('change', () => { if (chart) apply(); });

export function refreshWatermark() {
  if (watermarkEl) watermarkEl.textContent = opts.getTitle?.() || '';
}

// ---------- dialog ----------
const NAV = [
  ['Symbol', '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M9 5v18M9 9h-2v8h2M9 9h2v8H9M19 7v16M19 11h-2v7h2M19 11h2v7h-2"/></svg>'],
  ['Status line', '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M6 8h16M6 14h16M6 20h10"/></svg>'],
  ['Scales and lines', '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M7 5v16h16M7 21l5-6 4 3 6-8"/></svg>'],
  ['Canvas', ICONS.pen.replace('width="28" height="28"', 'width="22" height="22"')],
  ['Trading', '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M4 20l7-8 4 4 9-10M18 6h6v6"/></svg>'],
];
const ZONE_LIST = [
  ['UTC', '(UTC) UTC'], ['America/New_York', '(UTC-4) New York'], ['America/Chicago', '(UTC-5) Chicago'], ['America/Denver', '(UTC-6) Denver'],
  ['America/Los_Angeles', '(UTC-7) Los Angeles'], ['Europe/London', '(UTC+1) London'], ['Europe/Berlin', '(UTC+2) Frankfurt'], ['Asia/Dubai', '(UTC+4) Dubai'],
  ['Asia/Singapore', '(UTC+8) Singapore'], ['Asia/Tokyo', '(UTC+9) Tokyo'], ['Australia/Sydney', '(UTC+11) Sydney'],
];
const sel = (key, options, onChange) => (el) => {
  const s = h('select', { class: 'tvsel' }, options.map(([v, t]) => h('option', { value: v }, t)));
  s.value = String(S[key]);
  s.onchange = () => { S[key] = typeof options[0][0] === 'number' ? Number(s.value) : s.value; onChange?.(); apply(); };
  el.append(s);
};
const SCHEMA = {
  Symbol: [
    { sec: 'CANDLES' },
    { cc: 'body', label: 'Body', c: ['upBody', 'dnBody'] },
    { cc: 'border', label: 'Borders', c: ['upBorder', 'dnBorder'] },
    { cc: 'wick', label: 'Wick', c: ['upWick', 'dnWick'] },
    { sec: 'DATA MODIFICATION' },
    { label: 'Precision', ctl: sel('precision', [['default', 'Default'], ['0', '1'], ['1', '0.1'], ['2', '0.01'], ['3', '0.001'], ['4', '0.0001']]) },
    { label: 'Timezone', ctl: (el) => {
      const s = h('select', { class: 'tvsel' }, ZONE_LIST.map(([v, t]) => h('option', { value: v }, t)));
      s.value = opts.getTz();
      s.onchange = () => opts.setTz(s.value);
      el.append(s);
    } },
  ],
  'Status line': [
    { sec: 'INSTRUMENT' },
    { check: 'stChart', label: 'Chart values' },
    { check: 'stChange', label: 'Bar change values' },
    { check: 'stVolume', label: 'Volume' },
    { sec: 'INDICATORS' },
    { check: 'stIndTitles', label: 'Titles' },
    { check: 'stIndInputs', label: 'Inputs', indent: true },
    { check: 'stIndValues', label: 'Values' },
  ],
  'Scales and lines': [
    { sec: 'PRICE SCALE' },
    { label: 'Scale modes (A and L)', ctl: sel('scaleModes', [['hover', 'Visible on mouse over'], ['always', 'Always visible'], ['never', 'Hidden']]) },
    { label: 'Scales placement', ctl: sel('placement', [['right', 'Right'], ['left', 'Left']]) },
    { sec: 'PRICE LABELS & LINES' },
    { label: 'Symbol', ctl: sel('lastMode', [['both', 'Value, line'], ['value', 'Value'], ['line', 'Line'], ['hidden', 'Hidden']]) },
    { label: 'High and low', ctl: sel('hiLo', [['hidden', 'Hidden'], ['shown', 'Value']]) },
  ],
  Canvas: [
    { sec: 'CHART BASIC STYLES' },
    { label: 'Background', ctl: (el, rerender) => {
      const t = h('select', { class: 'tvsel' }, [h('option', { value: 'solid' }, 'Solid'), h('option', { value: 'gradient' }, 'Gradient')]);
      t.value = S.bgType;
      t.onchange = () => { S.bgType = t.value; apply(); rerender(); };
      el.append(t, colorSwatch('bg'));
      if (S.bgType === 'gradient') el.append(colorSwatch('bg2'));
    } },
    { cc: 'gridV', label: 'Vertical grid lines', c: ['gridVc'] },
    { cc: 'gridH', label: 'Horizontal grid lines', c: ['gridHc'] },
    { label: 'Crosshair', ctl: (el) => {
      el.append(colorSwatch('chColor'));
      const st = h('select', { class: 'tvsel', style: 'width:84px' }, ['solid', 'dashed', 'dotted'].map((v) => h('option', { value: v }, v[0].toUpperCase() + v.slice(1))));
      st.value = S.chStyle;
      st.onchange = () => { S.chStyle = st.value; apply(); };
      const w = h('select', { class: 'tvsel', style: 'width:64px' }, [1, 2, 3].map((v) => h('option', { value: v }, `${v}px`)));
      w.value = S.chWidth;
      w.onchange = () => { S.chWidth = Number(w.value); apply(); };
      el.append(st, w);
    } },
    { cc: 'watermark', label: 'Watermark', c: ['wmColor'] },
    { sec: 'SCALES' },
    { label: 'Text', ctl: (el) => {
      el.append(colorSwatch('scText'));
      const z = h('select', { class: 'tvsel', style: 'width:72px' }, [10, 11, 12, 13, 14, 16].map((v) => h('option', { value: v }, String(v))));
      z.value = S.scSize;
      z.onchange = () => { S.scSize = Number(z.value); apply(); };
      el.append(z);
    } },
    { label: 'Lines', ctl: (el) => el.append(colorSwatch('scLines')) },
    { sec: 'MARGINS' },
    { label: 'Top', ctl: (el) => el.append(numInput('mTop', 0, 60), h('span', { class: 'unit' }, '%')) },
    { label: 'Bottom', ctl: (el) => el.append(numInput('mBottom', 0, 60), h('span', { class: 'unit' }, '%')) },
    { label: 'Right', ctl: (el) => el.append(numInput('mRight', 0, 200), h('span', { class: 'unit' }, 'bars')) },
  ],
  Trading: [
    { sec: 'GENERAL' },
    { check: 'buySell', label: 'Buy/sell buttons', hint: 'Displays buy and sell buttons directly on the chart' },
    { sec: 'APPEARANCE' },
    { check: 'posLines', label: 'Positions and orders', hint: 'Draws entry, stop, target and pending order lines on the chart' },
  ],
};
function numInput(key, min, max) {
  const i = h('input', { type: 'number', class: 'tvin', style: 'width:80px', min, max, value: S[key] });
  i.onchange = () => { S[key] = Math.min(max, Math.max(min, parseFloat(i.value) || 0)); i.value = S[key]; apply(); };
  return i;
}
function colorSwatch(key) {
  const rgbaOk = /^#/.test(S[key]) || !S[key];
  const b = swatchBtn(S[key] || '#0f1117', (a) => colorPicker(a, S[key] || '#0f1117', (c) => {
    if (c.color) { S[key] = c.color; b.style.setProperty('--c', c.color); apply(); }
  }));
  if (!rgbaOk) b.style.setProperty('--c', S[key]);
  return b;
}

export function openSettings(startTab = 'Symbol') {
  dialog?.remove();
  closePopup();
  const snap = { ...S };
  let tab = startTab;
  const content = h('div', { class: 'scontent' });
  const nav = h('div', { class: 'snav' });
  const render = () => {
    nav.replaceChildren(...NAV.map(([n, ic]) => h('div', { class: `snavi${n === tab ? ' on' : ''}`, onclick: () => { tab = n; render(); } }, h('span', { html: ic }), n)));
    content.replaceChildren();
    SCHEMA[tab].forEach((it) => {
      if (it.sec) return content.append(h('div', { class: 'dsec' }, it.sec));
      if (it.check) {
        const c = h('input', { type: 'checkbox', class: 'tvchk' });
        c.checked = S[it.check];
        c.onchange = () => { S[it.check] = c.checked; apply(); };
        return content.append(h('div', { class: `srow${it.indent ? ' indent' : ''}` }, h('label', { class: 'chkrow' }, c, it.label), it.hint ? h('div', { class: 'shint' }, it.hint) : null));
      }
      if (it.cc) {
        const c = h('input', { type: 'checkbox', class: 'tvchk' });
        c.checked = S[it.cc];
        c.onchange = () => { S[it.cc] = c.checked; apply(); };
        return content.append(h('div', { class: 'srow two' }, h('label', { class: 'chkrow' }, c, it.label), h('div', { class: 'sctl' }, it.c.map(colorSwatch))));
      }
      const ctl = h('div', { class: 'sctl' });
      it.ctl(ctl, render);
      content.append(h('div', { class: 'srow two' }, h('span', {}, it.label), ctl));
    });
  };
  const finish = (ok) => {
    if (ok) save();
    else { S = snap; apply(); }
    dialog.remove();
    dialog = null;
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
    if (e.key === 'Enter' && e.target.tagName !== 'SELECT') finish(true);
  };
  document.addEventListener('keydown', onKey, true);
  const tpl = h('button', { class: 'tvbtn2 ghost', 'data-keeppop': true, onclick: () => {
    popup(tpl, h('div', { class: 'tvmenu small' },
      h('div', { class: 'tvrow', onclick: () => { S = { ...DEFAULTS }; apply(); closePopup(); render(); } }, h('span', { class: 'lb' }, 'Reset settings'))), { cls: 'tvflyout' });
  } }, 'Template ', h('span', { html: ICONS.chevdown }));
  dialog = h('div', { class: 'tvmodal', onpointerdown: (e) => { if (e.target === dialog) finish(false); } },
    h('div', { class: 'tvdialog sdialog' },
      h('div', { class: 'dhead' }, 'Settings', h('button', { class: 'x', html: ICONS.close, onclick: () => finish(false) })),
      h('div', { class: 'sbody' }, nav, content),
      h('div', { class: 'dfoot' }, tpl, h('span', { class: 'sp' }), h('button', { class: 'tvbtn2', onclick: () => finish(false) }, 'Cancel'), h('button', { class: 'tvbtn2 primary', onclick: () => finish(true) }, 'Ok'))));
  document.body.append(dialog);
  render();
}

// ---------- context menus ----------
function rowEl(it, close) {
  const row = h('div', { class: 'tvrow', onclick: () => { if (it.sub) return; close(); it.run?.(); } },
    h('span', { class: 'ic', html: it.icon ? ICONS[it.icon] : '' }), h('span', { class: 'lb' }, it.label),
    it.key ? h('span', { class: 'sc' }, it.key) : null,
    it.sub ? h('span', { class: 'sc', html: ICONS.chevron }) : null);
  if (it.check != null) row.querySelector('.ic').textContent = it.check ? '✓' : '';
  if (it.sub) {
    // Flyout to the right of the row (or the left when there is no room), shown while the pointer is on the row or the flyout.
    const fly = h('div', { class: 'tvmenu ctx tvsub' }, it.sub.map((s) => (s === '-' ? h('div', { class: 'tvsep' }) : rowEl(s, close))));
    fly.style.display = 'none';
    row.append(fly);
    row.addEventListener('pointerenter', () => {
      fly.style.display = '';
      const r = row.getBoundingClientRect();
      const fits = r.right + fly.offsetWidth < innerWidth - 4;
      fly.style.left = fits ? '100%' : 'auto';
      fly.style.right = fits ? 'auto' : '100%';
      fly.style.top = `${Math.min(-6, innerHeight - r.top - fly.offsetHeight - 4)}px`;
    });
    row.addEventListener('pointerleave', () => { fly.style.display = 'none'; });
  }
  return row;
}
const clamp = (el, x, y) => {
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - el.offsetWidth - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - el.offsetHeight - 4))}px`;
};
function menu(x, y, items) {
  document.querySelector('.tvctx')?.remove();
  const el = h('div', { class: 'tvpop tvctx' });
  const box = h('div', { class: 'tvmenu ctx' }, items.map((it) => (it === '-' ? h('div', { class: 'tvsep' }) : rowEl(it, () => el.remove()))));
  el.append(box);
  document.body.append(el);
  clamp(el, x, y);
  const off = (e) => { if (!el.contains(e.target)) { el.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
}

function screenshot() {
  const root = chart.getDom();
  const r = root.getBoundingClientRect();
  const cv = document.createElement('canvas');
  cv.width = r.width;
  cv.height = r.height;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = getComputedStyle(wrap).backgroundColor === 'rgba(0, 0, 0, 0)' ? '#0b0b0e' : getComputedStyle(wrap).backgroundColor;
  ctx.fillRect(0, 0, cv.width, cv.height);
  root.querySelectorAll('canvas').forEach((c) => {
    const b = c.getBoundingClientRect();
    ctx.drawImage(c, b.left - r.left, b.top - r.top, b.width, b.height);
  });
  const a = document.createElement('a');
  a.download = `${(opts.getTitle?.() || 'chart').replace(/[^\w-]+/g, '_')}.png`;
  a.href = cv.toDataURL('image/png');
  a.click();
}
function addTopbarIcons() {
  const bar = document.getElementById('topbar');
  const anchor = bar?.querySelector('.goto');
  if (!anchor) return;
  const mk = (title, svg, fn) => h('button', { class: 'tvicon', title, html: svg, onclick: fn });
  const ic = (d) => `<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  anchor.before(
    mk('Chart settings', ICONS.settings, () => openSettings()),
    mk('Fullscreen mode', ic('<path d="M6 11V6h5M17 6h5v5M22 17v5h-5M11 22H6v-5"/>'), () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())),
    mk('Take a snapshot', ic('<path d="M5 9h4l1.5-2.5h7L19 9h4v12H5z"/><circle cx="14" cy="15" r="3.5"/>'), screenshot),
  );
}

export function resetView() {
  chart.setBarSpace(8);
  chart.scrollToRealTime();
  D.setYAuto();
}

export function initChartSettings(o) {
  chart = o.chart;
  wrap = o.wrapEl;
  opts = o;
  addTopbarIcons();
  S = load();
  watermarkEl = h('div', { class: 'watermark' });
  wrap.prepend(watermarkEl);
  refreshWatermark();
  apply();
  // The order-entry menu (ordertools.js) owns right-click on the chart; add our entries to it, or replace it when a drawing is hit.
  o.chartEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const x = e.clientX;
    const y = e.clientY;
    setTimeout(() => {
      const hover = D.getHover();
      const orderMenu = document.querySelector('.tvpop:not(.tvctx)');
      if (hover) {
        orderMenu?.remove();
        D.select(hover);
        const ed = D.edOfId(hover);
        const pos = D.positionInfo(hover);
        const intervals = [['s', 'Seconds'], ['m', 'Minutes'], ['h', 'Hours'], ['d', 'Days']];
        return menu(x, y, [
          { label: 'Visual order', icon: 'front', sub: [
            { label: 'Bring to front', icon: 'front', run: () => D.order(hover, true) },
            { label: 'Send to back', icon: 'back', run: () => D.order(hover, false) },
          ] },
          { label: 'Visibility on intervals', icon: '', sub: intervals.map(([k, lb]) => ({
            label: lb, check: ed.vis[k] !== false, run: () => D.patch(hover, { vis: { [k]: ed.vis[k] === false } }),
          })) },
          ...(pos ? ['-', {
            label: 'Create limit order...', icon: 'alert',
            run: () => o.openOrderTicket?.(pos.entry, pos),
          }] : []),
          '-',
          { label: 'Clone', icon: 'clone', key: 'Ctrl + Drag', run: () => D.clone(hover) },
          { label: 'Copy', icon: 'copy', key: 'Ctrl + C', run: () => D.copy(hover) },
          ...(pos ? ['-', { label: 'Reverse', icon: '', run: () => D.reverse(hover) }] : []),
          '-',
          { label: ed.locked ? 'Unlock' : 'Lock', icon: ed.locked ? 'unlock' : 'lock', run: () => D.patch(hover, { locked: !ed.locked }) },
          { label: 'Hide', icon: 'eyeoff', run: () => { D.patch(hover, { vis: { s: false, m: false, h: false, d: false } }); D.select(null); } },
          { label: 'Remove', icon: 'trash', key: 'Del', run: () => D.remove(hover) },
          '-',
          { label: 'Settings...', icon: 'settings', run: () => o.openDrawingSettings?.(hover) },
        ]);
      }
      const mine = [
        { label: 'Reset chart view', icon: 'zoom', key: 'Alt + R', run: resetView },
        D.count() ? { label: `Remove ${D.count()} drawing${D.count() > 1 ? 's' : ''}`, icon: 'trash', run: () => D.removeAll() } : null,
        { label: 'Settings…', icon: 'settings', run: () => openSettings() },
      ].filter(Boolean);
      if (orderMenu) {
        const box = orderMenu.querySelector('.tvmenu');
        box.append(h('div', { class: 'tvsep' }), ...mine.map((it) => rowEl(it, () => orderMenu.remove())));
        clamp(orderMenu, x, y);
      } else menu(x, y, mine);
    }, 0);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.altKey && e.code === 'KeyR' && !e.shiftKey) { e.preventDefault(); resetView(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && D.getSelected()) D.copy(D.getSelected());
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV' && D.canPaste()) { e.preventDefault(); D.paste(); }
  });
}
