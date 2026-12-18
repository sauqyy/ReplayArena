import { registerOverlay } from 'klinecharts';
import { scoped } from './sessions.js';

const PANE = 'candle_pane';
const STORE_KEY = scoped('nq-replay-drawings-v1');

// ---------- style model ----------
export const BASE = {
  color: '#2962ff', width: 2, dash: 'solid',
  fillOn: true, fill: '#2962ff', fillOp: 0.2,
  extL: false, extR: false, mid: false,
  text: '', tc: '#d1d4dc', ts: 14, bold: false, italic: false, tv: 'inside', th: 'center',
  vis: { s: true, m: true, h: true, d: true },
  locked: false, title: '',
};

// A colour with its own opacity (1 or unset leaves it as it is).
export const ca = (hex, a) => (a == null || a >= 1 ? hex : rgba(hex, a));
export function rgba(hex, a) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
const dashOf = (d) =>
  d === 'solid' ? { style: 'solid', dashedValue: [2, 2] } : d === 'dashed' ? { style: 'dashed', dashedValue: [8, 5] } : { style: 'dashed', dashedValue: [2, 4] };

export function stylesOf(ed) {
  const d = dashOf(ed.dash);
  const poly = {
    style: ed.fillOn ? 'stroke_fill' : 'stroke',
    color: rgba(ed.fill, ed.fillOp),
    borderColor: ca(ed.color, ed.co), borderSize: ed.width, borderStyle: d.style, borderDashedValue: d.dashedValue,
  };
  const line = { color: ca(ed.color, ed.co), size: ed.width, style: d.style, dashedValue: d.dashedValue };
  return { line, polygon: poly, rect: { ...poly, borderRadius: 0 }, circle: poly, arc: line };
}

// ---------- tool catalogue ----------
// caps: which settings the dialog / floating bar expose for the tool.
export const POS_DEFAULTS = {
  lc: '#9598a1', ldash: 'solid',
  sc: '#f23645', sop: 0.2, gc: '#089981', gop: 0.2,
  tc: '#ffffff', ts: 12,
  plabels: true, stats: ['pts', 'pct', 'ticks', 'amount', 'rr'], compact: false, always: false,
  qty: 1, acct: 10000, riskUnit: '%', risk: 1,
};
const L = ['line', 'extend', 'text'];
export const DEFS = {
  trend: { label: 'Trendline', ov: 'tv_line', caps: L, ed: { tv: 'top', th: 'center' } },
  ray: { label: 'Ray', ov: 'tv_line', caps: L, ed: { extR: true, tv: 'top' } },
  info: { label: 'Info line', ov: 'tv_line', caps: L, ed: { info: true } },
  extended: { label: 'Extended line', ov: 'tv_line', caps: L, ed: { extL: true, extR: true, tv: 'top' } },
  hline: { label: 'Horizontal line', ov: 'tv_hline', caps: ['line', 'text'], ed: { tv: 'top', th: 'right' } },
  hray: { label: 'Horizontal ray', ov: 'tv_hline', caps: ['line', 'text'], ed: { ray: true, tv: 'top', th: 'left' } },
  vline: { label: 'Vertical line', ov: 'tv_vline', caps: ['line', 'text'] },
  crossline: { label: 'Crossline', ov: 'tv_cross', caps: ['line'] },
  channel: { label: 'Parallel channel', ov: 'tv_channel', caps: ['line', 'extend', 'fill', 'text'], ed: { fillOp: 0.1 } },
  fib: { label: 'Fib retracement', ov: 'tv_fib', caps: ['extend'], ed: { dash: 'solid', width: 1 } },
  xabcd: { label: 'XABCD pattern', ov: 'tv_xabcd', caps: ['line', 'fill'], ed: { labels: ['X', 'A', 'B', 'C', 'D'], color: '#089981', fill: '#089981', fillOp: 0.15 } },
  hs: { label: 'Head and shoulders', ov: 'tv_hs', caps: ['line', 'fill'], ed: { labels: ['', 'LS', '', 'H', '', 'RS', ''], color: '#2962ff', fillOp: 0.12 } },
  abcd: { label: 'ABCD pattern', ov: 'tv_abcd', caps: ['line'], ed: { labels: ['A', 'B', 'C', 'D'], color: '#089981' } },
  long: { label: 'Long position', ov: 'tv_long', caps: ['pos'], pos: true, ed: { ...POS_DEFAULTS } },
  short: { label: 'Short position', ov: 'tv_long', caps: ['pos'], pos: true, ed: { ...POS_DEFAULTS, short: true } },
  prange: { label: 'Price range', ov: 'tv_measure', caps: [], ed: { mode: 'price' } },
  drange: { label: 'Date range', ov: 'tv_measure', caps: [], ed: { mode: 'date' } },
  measure: { label: 'Date and price range', ov: 'tv_measure', caps: [], ed: {} },
  brush: { label: 'Brush', free: true, ov: 'tv_brush', caps: ['line'], ed: { width: 2, color: '#2962ff' } },
  highlighter: { label: 'Highlighter', free: true, ov: 'tv_brush', caps: ['line'], ed: { hl: true, width: 2, color: '#ffeb3b' } },
  arrowmarker: { label: 'Arrow marker', ov: 'tv_arrowm', caps: ['line', 'fill', 'text'], ed: { fillOn: true, fill: '#2962ff', fillOp: 0.9, width: 1 } },
  arrow: { label: 'Arrow', ov: 'tv_arrow', caps: ['line', 'text'], ed: {} },
  arrowup: { label: 'Arrow mark up', ov: 'tv_arrowmark', caps: ['line', 'text'], ed: { dir: 'up', color: '#089981', tv: 'bottom' } },
  arrowdown: { label: 'Arrow mark down', ov: 'tv_arrowmark', caps: ['line', 'text'], ed: { dir: 'down', color: '#f23645', tv: 'top' } },
  rect: { label: 'Rectangle', ov: 'tv_rect', caps: ['line', 'fill', 'mid', 'text'], ed: {} },
  rrect: { label: 'Rotated rectangle', ov: 'tv_rrect', caps: ['line', 'fill', 'text'], ed: {} },
  path: { label: 'Path', ov: 'tv_path', caps: ['line', 'text'], ed: {} },
  circle: { label: 'Circle', ov: 'tv_circle', caps: ['line', 'fill', 'text'], ed: {} },
  ellipse: { label: 'Ellipse', ov: 'tv_ellipse', caps: ['line', 'fill', 'text'], ed: {} },
  polyline: { label: 'Polyline', ov: 'tv_polyline', caps: ['line', 'fill', 'text'], ed: {} },
  triangle: { label: 'Triangle', ov: 'tv_triangle', caps: ['line', 'fill', 'text'], ed: {} },
  arc: { label: 'Arc', ov: 'tv_arc', caps: ['line', 'text'], ed: {} },
  curve: { label: 'Curve', ov: 'tv_curve', caps: ['line', 'text'], ed: {} },
  dcurve: { label: 'Double curve', ov: 'tv_dcurve', caps: ['line', 'text'], ed: {} },
  text: { label: 'Text', ov: 'tv_text', caps: ['text'], ed: { kind: 'text', text: 'Text', tc: '#d1d4dc' }, openText: true },
  note: { label: 'Note', ov: 'tv_text', caps: ['line', 'fill', 'text'], ed: { kind: 'note', text: 'Note', fill: '#f5a623', fillOp: 0.9, color: '#f5a623', tc: '#131722', width: 1 }, openText: true },
  label: { label: 'Price label', ov: 'tv_text', caps: ['line', 'fill', 'text'], ed: { kind: 'label', fill: '#2962ff', fillOp: 1, color: '#2962ff', tc: '#ffffff', width: 1 } },
  emoji: { label: 'Emoji', ov: 'tv_text', caps: [], ed: { kind: 'emoji', ts: 30 } },
};

// ---------- module state ----------
let chart;
let opts = {};
const listeners = new Set();
let selectedId = null;
let hoverId = null;
let activeKey = null;
let progressId = null;
let overlayDrag = false; // a finger or mouse is dragging a drawing
let magnetMode = 'normal';
let keepDrawing = false;
let hiddenAll = false;
let lockedAll = false;
let zTop = 10;
let curTf = 300;
const ids = new Set();

const emit = (type, data) => listeners.forEach((f) => f(type, data));
export const on = (f) => listeners.add(f);

const edOf = (o) => ({ ...BASE, ...(o.name === 'tv_long' ? POS_DEFAULTS : {}), ...(o.extendData || {}) });
const fmtPx = (v) => (v == null ? '' : Number(v).toFixed(2));

// ---------- geometry helpers ----------
const bbox = (c) => {
  const xs = c.map((p) => p.x);
  const ys = c.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
function extend(a, b, l, r) {
  if (!l && !r) return [a, b];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!len) return [a, b];
  const K = 20000;
  const ux = dx / len;
  const uy = dy / len;
  return [l ? { x: a.x - ux * K, y: a.y - uy * K } : a, r ? { x: b.x + ux * K, y: b.y + uy * K } : b];
}
function arrowHead(a, b, size = 10) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const p = (d) => ({ x: b.x - size * Math.cos(ang + d), y: b.y - size * Math.sin(ang + d) });
  return [b, p(0.45), p(-0.45)];
}
function bezier(pts, n = 40) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let q = pts;
    while (q.length > 1) q = q.slice(1).map((p, j) => ({ x: q[j].x + (p.x - q[j].x) * t, y: q[j].y + (p.y - q[j].y) * t }));
    out.push(q[0]);
  }
  return out;
}
function textFigs(ed, bx, text = ed.text, interactive = false) {
  if (!text) return [];
  const lines = String(text).split('\n');
  const lh = ed.ts * 1.3;
  const x = ed.th === 'left' ? bx.x0 + 6 : ed.th === 'right' ? bx.x1 - 6 : (bx.x0 + bx.x1) / 2;
  const align = ed.th === 'left' ? 'left' : ed.th === 'right' ? 'right' : 'center';
  let base = 'middle';
  let y = (bx.y0 + bx.y1) / 2;
  if (ed.tv === 'top') { base = 'bottom'; y = bx.y0 - 4; }
  else if (ed.tv === 'bottom') { base = 'top'; y = bx.y1 + 4; }
  const attrs = lines.map((t, i) => {
    const yy = base === 'middle' ? y + (i - (lines.length - 1) / 2) * lh : base === 'top' ? y + i * lh : y - (lines.length - 1 - i) * lh;
    return { x, y: yy, text: t, align, baseline: base };
  });
  return [{ type: 'text', ignoreEvent: !interactive, attrs, styles: textStyle(ed) }];
}
const textStyle = (ed, extra = {}) => ({
  style: 'fill', color: ca(ed.tc, ed.tco), size: ed.ts,
  weight: `${ed.italic ? 'italic ' : ''}${ed.bold ? 'bold' : 'normal'}`,
  family: 'Trebuchet MS, Roboto, sans-serif',
  backgroundColor: 'rgba(0,0,0,0)', borderSize: 0,
  paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0, ...extra,
});
const poly = (coordinates, styles) => ({ type: 'polygon', attrs: { coordinates }, styles });
const line = (coordinates, styles) => ({ type: 'line', attrs: { coordinates }, styles });

function fmtDur(sec) {
  sec = Math.abs(sec);
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return [d && `${d}d`, h && `${h}h`, (m || (!d && !h)) && `${m}m`].filter(Boolean).join(' ');
}

// ---------- overlay templates ----------
// Shift while dragging any handle: keep the handle on the axis it has moved furthest along.
let dragStart = null;
function lockAxis({ points, performPointIndex: i }) {
  const s0 = dragStart?.[i];
  if (!shiftDown || !s0 || dragStart.length !== points.length) return;
  const p = points[i];
  const a = chart.convertToPixel(s0, { paneId: 'candle_pane' });
  const b = chart.convertToPixel(p, { paneId: 'candle_pane' });
  if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) p.value = s0.value;
  else { p.timestamp = s0.timestamp; delete p.dataIndex; }
}

function reg(name, totalStep, create, extra = {}) {
  registerOverlay({
    name, totalStep,
    needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: (p) => {
      if (!p.coordinates.length) return [];
      return create({ ...p, ed: edOf(p.overlay), c: p.coordinates, pts: p.overlay.points });
    },
    performEventPressedMove: lockAxis,
    ...extra,
  });
}

reg('tv_line', 3, ({ c, ed, pts }) => {
  if (c.length < 2) return [];
  const out = [line(extend(c[0], c[1], ed.extL, ed.extR))];
  let text = ed.text;
  if (ed.info && pts[1]) {
    const dv = pts[1].value - pts[0].value;
    const bars = Math.round(((pts[1].timestamp - pts[0].timestamp) / 1000) / curTf);
    text = `${dv >= 0 ? '+' : ''}${dv.toFixed(2)} (${((dv / pts[0].value) * 100).toFixed(2)}%)  ${bars} bars`;
  }
  return out.concat(textFigs(ed, bbox(c), text));
});
reg('tv_hline', 2, ({ c, ed, bounding }) => {
  const y = c[0].y;
  const x0 = ed.ray ? c[0].x : 0;
  return [line([{ x: x0, y }, { x: bounding.width, y }])].concat(textFigs(ed, { x0, x1: bounding.width, y0: y, y1: y }));
});
reg('tv_vline', 2, ({ c, ed, bounding }) => {
  const x = c[0].x;
  return [line([{ x, y: 0 }, { x, y: bounding.height }])].concat(textFigs(ed, { x0: x, x1: x, y0: 8, y1: 8 }));
});
reg('tv_cross', 2, ({ c, bounding }) => [
  line([{ x: 0, y: c[0].y }, { x: bounding.width, y: c[0].y }]),
  line([{ x: c[0].x, y: 0 }, { x: c[0].x, y: bounding.height }]),
]);
reg('tv_channel', 4, ({ c, ed }) => {
  if (c.length < 2) return [];
  const a = extend(c[0], c[1], ed.extL, ed.extR);
  if (c.length < 3) return [line(a)];
  const dx = c[1].x - c[0].x;
  const off = dx ? c[2].y - (c[0].y + ((c[1].y - c[0].y) * (c[2].x - c[0].x)) / dx) : 0;
  const b = extend({ x: c[0].x, y: c[0].y + off }, { x: c[1].x, y: c[1].y + off }, ed.extL, ed.extR);
  const mid = [{ x: (a[0].x + b[0].x) / 2, y: (a[0].y + b[0].y) / 2 }, { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 }];
  return [
    poly([a[0], a[1], b[1], b[0]], { style: ed.fillOn ? 'fill' : 'stroke', color: rgba(ed.fill, ed.fillOp), borderSize: 0 }),
    line(a), line(b),
    line(mid, { style: 'dashed', dashedValue: [4, 4], size: 1 }),
  ].concat(textFigs(ed, bbox([...a, ...b])));
});
// Fib levels, in the order the settings dialog lists them: the left column, then the right one.
const FIB_LEVELS = [
  [0, 1], [0.705, 0], [0.62, 0], [0.5, 0], [0.79, 0], [2.5, 0], [1, 1], [-2.5, 1], [2, 0], [-2.25, 1], [2.25, 0], [4, 0],
  [-2, 1], [-4.5, 1], [4.25, 0], [4.5, 0], [-4.25, 1], [-4, 1], [2.272, 0], [2, 0], [3.272, 0], [4, 0], [4.414, 0], [4.764, 0],
];
const FIB_COLORS = { 18: '#ff9800', 19: '#089981', 21: '#f23645', 22: '#e91e63', 23: '#089981' };
export const FIB_DEFAULT = {
  levels: FIB_LEVELS.map(([r, on], i) => ({ r, on: !!on, c: FIB_COLORS[i] || '#787b86', o: 1 })),
  bg: true, bgOp: 0.15, rev: false, tl: false, tlc: '#787b86', tlo: 1, tldash: 'dashed',
};
reg('tv_fib', 3, ({ c, ed, pts, bounding }) => {
  if (c.length < 2) return [];
  const f = ed.fib || FIB_DEFAULT;
  const xl = ed.extL ? 0 : Math.min(c[0].x, c[1].x);
  const xr = ed.extR ? bounding.width : Math.max(c[0].x, c[1].x);
  const [a, b] = f.rev ? [c[0], c[1]] : [c[1], c[0]];
  const [pa, pb] = f.rev ? [pts[0], pts[1]] : [pts[1], pts[0]];
  const yAt = (r) => a.y + (b.y - a.y) * r;
  const levels = f.levels.filter((l) => l.on && Number.isFinite(l.r)).sort((p, q) => p.r - q.r);
  const out = [];
  if (f.bg) {
    for (let i = 0; i < levels.length - 1; i++) {
      const ya = yAt(levels[i].r);
      const yb = yAt(levels[i + 1].r);
      out.push({ type: 'rect', ignoreEvent: true, attrs: { x: xl, y: Math.min(ya, yb), width: xr - xl, height: Math.abs(yb - ya) }, styles: { style: 'fill', color: rgba(levels[i + 1].c, f.bgOp), borderSize: 0 } });
    }
  }
  const d = dashOf(ed.dash);
  levels.forEach((l) => {
    const y = yAt(l.r);
    out.push(line([{ x: xl, y }, { x: xr, y }], { color: ca(l.c, l.o), size: ed.width, style: d.style, dashedValue: d.dashedValue }));
    const v = pa.value + (pb.value - pa.value) * l.r;
    out.push({ type: 'text', ignoreEvent: true, attrs: { x: xl - 6, y, text: `${l.r} (${fmtPx(v)})`, align: 'right', baseline: 'middle' }, styles: textStyle(ed, { color: ca(l.c, l.o), size: 12 }) });
  });
  if (f.tl) out.push(line([c[0], c[1]], { ...dashOf(f.tldash), size: 1, color: ca(f.tlc, f.tlo) }));
  return out;
});
function labeled(links, fills, dashes) {
  return ({ c, ed }) => {
    const out = [];
    fills.forEach((f) => { if (f.every((i) => c[i]) && ed.fillOn) out.push(poly(f.map((i) => c[i]), { style: 'fill', color: rgba(ed.fill, ed.fillOp), borderSize: 0 })); });
    if (c.length > 1) out.push(line(c));
    dashes.forEach(([a, b]) => { if (c[a] && c[b]) out.push(line([c[a], c[b]], { style: 'dashed', dashedValue: [4, 4], size: 1 })); });
    c.forEach((p, i) => {
      const t = ed.labels?.[i];
      if (!t) return;
      const above = (c[i - 1] ? c[i - 1].y > p.y : true) && (c[i + 1] ? c[i + 1].y > p.y : true);
      out.push({ type: 'text', ignoreEvent: true, attrs: { x: p.x, y: p.y + (above ? -8 : 8), text: t, align: 'center', baseline: above ? 'bottom' : 'top' }, styles: textStyle(ed, { color: ed.color, size: 13, weight: 'bold' }) });
    });
    return out;
  };
}
reg('tv_xabcd', 6, labeled(0, [[0, 1, 2], [2, 3, 4]], [[0, 2], [1, 3], [2, 4], [0, 4]]));
reg('tv_abcd', 5, labeled(0, [], [[0, 2], [1, 3]]));
reg('tv_hs', 8, labeled(0, [[2, 3, 4]], [[2, 4]]));

reg('tv_rect', 3, ({ c, ed }) => {
  if (c.length < 2) return [];
  const b = bbox(c);
  const out = [{ type: 'rect', attrs: { x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 } }];
  if (ed.mid) out.push(line([{ x: b.x0, y: (b.y0 + b.y1) / 2 }, { x: b.x1, y: (b.y0 + b.y1) / 2 }], { style: 'dashed', dashedValue: [4, 4] }));
  return out.concat(textFigs(ed, b));
}, {
  totalStep: 3,
  // Points once drawn: 0 TL, 1 TR, 2 BR, 3 BL, 4 top, 5 right, 6 bottom, 7 left.
  performEventPressedMove: ({ points, performPointIndex: i }) => {
    if (points.length < 8) return;
    let L = [0, 3, 7].includes(i) ? points[i].timestamp : points[0].timestamp;
    let R = [1, 2, 5].includes(i) ? points[i].timestamp : points[1].timestamp;
    let T = [0, 1, 4].includes(i) ? points[i].value : points[0].value;
    let B = [2, 3, 6].includes(i) ? points[i].value : points[2].value;
    const M = (a, b) => (a + b) / 2;
    if (shiftDown && rectStart && i < 4) {
      // Shift: scale from the opposite corner, keeping the rectangle's original proportions
      const mL = i === 0 || i === 3;
      const mT = i === 0 || i === 1;
      const pxOf = (t, v) => chart.convertToPixel({ timestamp: t, value: v }, { paneId: 'candle_pane' });
      const tl = pxOf(rectStart.L, rectStart.T);
      const br = pxOf(rectStart.R, rectStart.B);
      const w0 = Math.max(1, br.x - tl.x);
      const h0 = Math.max(1, br.y - tl.y);
      const o = { x: mL ? br.x : tl.x, y: mT ? br.y : tl.y }; // fixed opposite corner
      const n = pxOf(mL ? L : R, mT ? T : B);
      const k = Math.max(Math.abs(n.x - o.x) / w0, Math.abs(n.y - o.y) / h0);
      const c = chart.convertFromPixel([{ x: o.x + (mL ? -1 : 1) * w0 * k, y: o.y + (mT ? -1 : 1) * h0 * k }], { paneId: 'candle_pane' })[0];
      if (c) {
        if (mL) L = c.timestamp; else R = c.timestamp;
        if (mT) T = c.value; else B = c.value;
      }
    }
    [[L, T], [R, T], [R, B], [L, B], [M(L, R), T], [R, M(T, B)], [M(L, R), B], [L, M(T, B)]].forEach(([t, v], k) => {
      points[k].timestamp = t;
      points[k].value = v;
      delete points[k].dataIndex;
    });
  },
});
reg('tv_rrect', 4, ({ c, ed }) => {
  if (c.length < 2) return [];
  if (c.length < 3) return [line(c)];
  const dx = c[1].x - c[0].x;
  const dy = c[1].y - c[0].y;
  const len = Math.hypot(dx, dy) || 1;
  const d = ((c[2].x - c[0].x) * -dy + (c[2].y - c[0].y) * dx) / len;
  const nx = (-dy / len) * d;
  const ny = (dx / len) * d;
  const pts = [c[0], c[1], { x: c[1].x + nx, y: c[1].y + ny }, { x: c[0].x + nx, y: c[0].y + ny }];
  return [poly(pts)].concat(textFigs(ed, bbox(pts)));
});
reg('tv_circle', 3, ({ c, ed }) => {
  if (c.length < 2) return [];
  const r = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
  return [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r } }].concat(textFigs(ed, { x0: c[0].x - r, x1: c[0].x + r, y0: c[0].y - r, y1: c[0].y + r }));
});
reg('tv_ellipse', 3, ({ c, ed }) => {
  if (c.length < 2) return [];
  const b = bbox(c);
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const rx = (b.x1 - b.x0) / 2;
  const ry = (b.y1 - b.y0) / 2;
  const pts = Array.from({ length: 72 }, (_, i) => ({ x: cx + rx * Math.cos((i / 72) * 2 * Math.PI), y: cy + ry * Math.sin((i / 72) * 2 * Math.PI) }));
  return [poly(pts)].concat(textFigs(ed, b));
});
reg('tv_triangle', 4, ({ c, ed }) => (c.length < 2 ? [] : [poly(c)].concat(textFigs(ed, bbox(c)))));
reg('tv_polyline', 6, ({ c, ed }) => (c.length < 2 ? [] : [poly(c)].concat(textFigs(ed, bbox(c)))));
reg('tv_path', 4, ({ c, ed }) => {
  if (c.length < 2) return [];
  return [line(c), poly(arrowHead(c[c.length - 2], c[c.length - 1], 12), { style: 'fill', color: ca(ed.color, ed.co), borderSize: 0 })].concat(textFigs(ed, bbox(c)));
});
reg('tv_arrow', 3, ({ c, ed }) => {
  if (c.length < 2) return [];
  return [line(c), poly(arrowHead(c[0], c[1], 12), { style: 'fill', color: ca(ed.color, ed.co), borderSize: 0 })].concat(textFigs(ed, bbox(c)));
});
reg('tv_arrowm', 3, ({ c, ed }) => {
  if (c.length < 2) return [];
  const [a, b] = c;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const nx = -uy;
  const ny = ux;
  const hl = Math.min(len * 0.45, 26);
  const P = (t, w) => ({ x: a.x + ux * t + nx * w, y: a.y + uy * t + ny * w });
  const pts = [P(0, 1), P(len - hl, 5), P(len - hl, 13), P(len, 0), P(len - hl, -13), P(len - hl, -5), P(0, -1)];
  return [poly(pts)].concat(textFigs(ed, bbox(c)));
});
reg('tv_arrowmark', 2, ({ c, ed }) => {
  const { x, y } = c[0];
  const s = ed.dir === 'up' ? 1 : -1;
  const pts = [[0, 0], [14, 15], [6, 15], [6, 36], [-6, 36], [-6, 15], [-14, 15]].map(([dx, dy]) => ({ x: x + dx, y: y + s * dy }));
  return [poly(pts, { style: 'fill', color: ca(ed.color, ed.co), borderSize: 0 })].concat(textFigs(ed, { x0: x, x1: x, y0: y - (s > 0 ? 0 : 36), y1: y + (s > 0 ? 36 : 0) }));
});
const sampled = (pts) => ({ c, ed }) => (c.length < 2 ? [] : [line(pts(c))].concat(textFigs(ed, bbox(c))));
reg('tv_curve', 4, sampled((c) => (c.length < 3 ? c : bezier([c[0], c[2], c[1]]))));
reg('tv_dcurve', 5, sampled((c) => (c.length < 4 ? c : bezier([c[0], c[2], c[3], c[1]]))));
reg('tv_arc', 4, ({ c, ed }) => {
  if (c.length < 3) return c.length === 2 ? [line(c)] : [];
  const [a, b, m] = c;
  const d = 2 * (a.x * (b.y - m.y) + b.x * (m.y - a.y) + m.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return [line([a, b])];
  const sq = (p) => p.x * p.x + p.y * p.y;
  const cx = (sq(a) * (b.y - m.y) + sq(b) * (m.y - a.y) + sq(m) * (a.y - b.y)) / d;
  const cy = (sq(a) * (m.x - b.x) + sq(b) * (a.x - m.x) + sq(m) * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  const ang = (p) => Math.atan2(p.y - cy, p.x - cx);
  const n2 = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const a0 = ang(a);
  const span = n2(ang(b) - a0);
  const cw = n2(ang(m) - a0) < span;
  const total = cw ? span : span - 2 * Math.PI;
  const pts = Array.from({ length: 49 }, (_, i) => ({ x: cx + r * Math.cos(a0 + (total * i) / 48), y: cy + r * Math.sin(a0 + (total * i) / 48) }));
  return [line(pts)].concat(textFigs(ed, bbox(pts)));
});

reg('tv_brush', 2, ({ c, ed, barSpace, yAxis, pts }) => {
  const rel = ed.rel;
  if (!rel || !yAxis) return [];
  const co = rel.map(([rx, dv]) => ({ x: c[0].x + rx * barSpace.bar, y: yAxis.convertToPixel(pts[0].value + dv) }));
  const col = ed.hl ? rgba(ed.color, 0.4 * (ed.co ?? 1)) : ca(ed.color, ed.co);
  return [line(co, { color: col, size: ed.hl ? ed.width * 6 : ed.width, style: 'solid' })];
}, { needDefaultPointFigure: false, performEventPressedMove: () => {} });

reg('tv_text', 2, ({ c, ed, pts }) => {
  const { x, y } = c[0];
  let text = ed.text;
  if (ed.kind === 'label') text = fmtPx(pts[0].value);
  if (!text) text = ' ';
  const boxed = ed.kind === 'note' || ed.kind === 'label';
  const st = boxed
    ? textStyle(ed, { style: 'stroke_fill', backgroundColor: rgba(ed.fill, ed.fillOp), borderColor: ca(ed.color, ed.co), borderSize: ed.width, borderRadius: 3, paddingLeft: 7, paddingRight: 7, paddingTop: 5, paddingBottom: 5 })
    : textStyle(ed);
  if (ed.kind === 'emoji') st.size = ed.ts;
  const lines = String(text).split('\n');
  const lh = ed.ts * (boxed ? 1.9 : 1.3);
  return [{ type: 'text', attrs: lines.map((t, i) => ({ x, y: y + (i - (lines.length - 1) / 2) * lh, text: t, align: 'center', baseline: 'middle' })), styles: st }];
});

reg('tv_measure', 3, ({ c, ed, pts }) => {
  if (c.length < 2 || pts.length < 2 || pts[1].value == null) return [];
  const up = pts[1].value >= pts[0].value;
  const col = up ? '#2962ff' : '#f23645';
  const b = bbox(c);
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const mode = ed.mode || 'both';
  const out = [{ type: 'rect', ignoreEvent: true, attrs: { x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 }, styles: { style: 'fill', color: rgba(col, 0.15), borderSize: 0 } }];
  const arrow = (a, z) => [line([a, z], { color: col, size: 1 }), poly(arrowHead(a, z, 8), { style: 'fill', color: col, borderSize: 0 })];
  const dy = c[1].y - c[0].y;
  const dx = c[1].x - c[0].x;
  if (mode !== 'date' && Math.abs(dy) > 1) out.push(...arrow({ x: cx, y: c[0].y }, { x: cx, y: c[1].y }));
  if (mode !== 'price' && Math.abs(dx) > 1) out.push(...arrow({ x: c[0].x, y: cy }, { x: c[1].x, y: cy }));
  const dv = pts[1].value - pts[0].value;
  const secs = (pts[1].timestamp - pts[0].timestamp) / 1000;
  const bars = Math.round(secs / curTf);
  const l1 = mode === 'date' ? `${bars} bars, ${fmtDur(secs)}` : `${dv >= 0 ? '+' : ''}${dv.toFixed(2)} (${((dv / pts[0].value) * 100).toFixed(2)}%) ${Math.round(dv / 0.25)}`;
  const l2 = mode === 'both' ? `${bars} bars, ${fmtDur(secs)}` : '';
  const st = textStyle(ed, { color: '#fff', size: 12, style: 'fill', backgroundColor: col, borderRadius: 3, paddingLeft: 7, paddingRight: 7, paddingTop: 4, paddingBottom: 4 });
  const ty = up ? b.y0 - 14 : b.y1 + 14;
  out.push({ type: 'text', ignoreEvent: true, attrs: [{ x: cx, y: ty - (l2 && up ? 20 : 0), text: l1, align: 'center', baseline: 'middle' }].concat(l2 ? [{ x: cx, y: ty + (up ? 0 : 20), text: l2, align: 'center', baseline: 'middle' }] : []), styles: st });
  return out;
});

// Long / short position: placed with one click (like TradingView). Points:
// 0 = entry (left), 1 = right edge (width handle), 2 = target (left), 3 = stop (left)
const posCache = new WeakMap();
const fmtMoney = (n) => Math.round(n).toLocaleString('en-US');
let shiftDown = false;
let rectStart = null; // rectangle box when a drag began (for Shift axis lock)
window.addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftDown = true; });
window.addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftDown = false; });
window.addEventListener('blur', () => { shiftDown = false; });
// Mouse events carry the live Shift state, so it is right even if a key event was missed (focus, iframes).
for (const t of ['mousemove', 'pointermove', 'mousedown', 'pointerdown']) window.addEventListener(t, (e) => { shiftDown = e.shiftKey; }, true);

// A rectangle is drawn with two clicks; give it 4 corner + 4 edge-midpoint handles.
function expandRect(o) {
  if (o.points.length !== 2) return;
  const [a, b] = o.points;
  const L = Math.min(a.timestamp, b.timestamp);
  const R = Math.max(a.timestamp, b.timestamp);
  const T = Math.max(a.value, b.value);
  const B = Math.min(a.value, b.value);
  const M = (x, y) => (x + y) / 2;
  chart.overrideOverlay({
    id: o.id,
    points: [[L, T], [R, T], [R, B], [L, B], [M(L, R), T], [R, M(T, B)], [M(L, R), B], [L, M(T, B)]].map(([timestamp, value]) => ({ timestamp, value })),
  });
}
function expandPosition(o) {
  const ed = edOf(o);
  const p0 = o.points[0];
  const price = p0.value;
  const d = Math.max(10, Math.round((price * 0.005) / 0.25) * 0.25);
  const bars = Math.max(4, Math.round(200 / chart.getBarSpace()));
  const sgn = ed.short ? -1 : 1;
  const ts = p0.timestamp;
  chart.overrideOverlay({
    id: o.id,
    points: [
      { timestamp: ts, value: price },
      { timestamp: ts + bars * curTf * 1000, value: price },
      { timestamp: ts, value: price + sgn * d },
      { timestamp: ts, value: price - sgn * d },
    ],
  });
}
export const POS_STATS = [['pts', 'Price offset'], ['pct', 'Percent'], ['ticks', 'Ticks'], ['amount', 'Amount'], ['rr', 'Risk/reward ratio']];
const TICK = 0.25;
const yFig = (ed, y, text, col, bounding) => ({
  type: 'text', ignoreEvent: true,
  attrs: { x: bounding.width, y, text, align: 'right', baseline: 'middle' },
  styles: textStyle(ed, { color: '#fff', size: 12, backgroundColor: col, borderRadius: 2, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3 }),
});
reg('tv_long', 2, ({ c, ed, pts, overlay }) => {
  if (c.length < 4) return [];
  const x0 = c[0].x;
  const x1 = Math.max(c[1].x, x0 + 10);
  const entry = c[0].y;
  const lineSt = { color: ca(ed.lc, ed.lco), size: 1, ...dashOf(ed.ldash) };
  const box = (y, col, op) => ({ type: 'rect', attrs: { x: x0, y: Math.min(entry, y), width: x1 - x0, height: Math.abs(y - entry) }, styles: { style: 'fill', color: rgba(col, op), borderSize: 0 } });
  const label = (txt, x, y, col) => ({ type: 'text', ignoreEvent: true, attrs: { x, y, text: txt, align: 'center', baseline: 'middle' }, styles: textStyle(ed, { color: ca(ed.tc, ed.tco), size: ed.ts, backgroundColor: col, borderRadius: 3, paddingLeft: 7, paddingRight: 7, paddingTop: 4, paddingBottom: 4 }) });
  const pv = opts.getPointValue?.() ?? 20;
  const qty = ed.qty || 1;
  const stats = (v) => {
    const dv = Math.abs(v - pts[0].value);
    const parts = [];
    if (ed.stats.includes('pts')) parts.push(dv.toFixed(2));
    if (ed.stats.includes('pct')) parts.push(`(${((dv / pts[0].value) * 100).toFixed(2)}%)`);
    if (ed.stats.includes('ticks')) parts.push(fmtMoney(dv / TICK));
    let s = parts.join(' ');
    if (ed.stats.includes('amount')) s += `${s ? ', ' : ''}${ed.compact ? '' : 'Amount: '}${fmtMoney(dv * pv * qty)}`;
    return s;
  };
  const show = ed.always || overlay.id === opts.getSelected?.() || overlay.id === opts.getHover?.();
  const tpY = c[2].y;
  const slY = c[3].y;
  const mx = (x0 + x1) / 2;
  const reward = Math.abs(pts[2].value - pts[0].value);
  const risk = Math.abs(pts[3].value - pts[0].value);
  const out = [
    box(tpY, ed.gc, ed.gop), box(slY, ed.sc, ed.sop),
    line([{ x: x0, y: tpY }, { x: x1, y: tpY }], lineSt),
    line([{ x: x0, y: slY }, { x: x1, y: slY }], lineSt),
    line([{ x: x0, y: entry }, { x: x1, y: entry }], lineSt),
  ];
  if (show) {
    const tpTxt = stats(pts[2].value);
    const slTxt = stats(pts[3].value);
    if (tpTxt) out.push(label(`${ed.compact ? '' : 'Target: '}${tpTxt}`, mx, tpY + (tpY <= entry ? -14 : 14), ed.gc));
    if (slTxt) out.push(label(`${ed.compact ? '' : 'Stop: '}${slTxt}`, mx, slY + (slY >= entry ? 14 : -14), ed.sc));
    if (ed.stats.includes('rr')) out.push(label(`${ed.compact ? 'R:R' : 'Risk/reward ratio:'} ${(reward / (risk || 1)).toFixed(2)}`, mx, entry, '#363a45'));
  }
  return out;
}, {
  needDefaultYAxisFigure: false,
  createYAxisFigures: ({ overlay, coordinates, bounding }) => {
    const ed = edOf(overlay);
    if (!ed.plabels || coordinates.length < 4) return [];
    const p = overlay.points;
    const f = (v) => Number(v).toFixed(2);
    return [
      yFig(ed, coordinates[2].y, f(p[2].value), ed.gc, bounding),
      yFig(ed, coordinates[3].y, f(p[3].value), ed.sc, bounding),
      yFig(ed, coordinates[0].y, f(p[0].value), '#434651', bounding),
    ];
  },
  performEventPressedMove: ({ points, performPointIndex: i }) => {
    const tf = curTf * 1000;
    const st = posCache.get(points) || { w: points[1].timestamp - points[0].timestamp, tp: points[2].value - points[0].value, sl: points[3].value - points[0].value };
    const [p0, p1, p2, p3] = points;
    const sgn = st.tp >= 0 ? 1 : -1;
    if (i === 1) {
      st.w = Math.max(tf, p1.timestamp - p0.timestamp);
    } else if (i === 2) {
      st.tp = sgn > 0 ? Math.max(TICK, p2.value - p0.value) : Math.min(-TICK, p2.value - p0.value);
    } else if (i === 3) {
      st.sl = sgn > 0 ? Math.min(-TICK, p3.value - p0.value) : Math.max(TICK, p3.value - p0.value);
    }
    const put = (p, ts, v) => { p.timestamp = ts; p.value = v; delete p.dataIndex; };
    put(p1, p0.timestamp + st.w, p0.value);
    put(p2, p0.timestamp, p0.value + st.tp);
    put(p3, p0.timestamp, p0.value + st.sl);
    posCache.set(points, st);
  },
});

// ---------- public api ----------
const snapshot = (o) => ({
  name: o.name,
  points: o.points.map((p) => ({ timestamp: p.timestamp, value: p.value })),
  ed: o.extendData,
  z: o.zLevel,
});
export function save() {
  try {
    const list = [];
    ids.forEach((id) => {
      const o = chart.getOverlayById(id);
      if (o) list.push(snapshot(o));
    });
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch { /* storage unavailable */ }
}

const tfClass = (s) => (s < 60 ? 's' : s < 3600 ? 'm' : s < 86400 ? 'h' : 'd');
function applyVisibility(id) {
  const o = chart.getOverlayById(id);
  if (!o) return;
  const ed = edOf(o);
  chart.overrideOverlay({ id, visible: !hiddenAll && ed.vis[tfClass(curTf)] !== false });
}
export function setTimeframe(sec) {
  curTf = sec;
  ids.forEach(applyVisibility);
  if (selectedId) {
    const o = chart.getOverlayById(selectedId);
    if (o && !o.visible) select(null);
  }
}

// Resize cursor while hovering a control point; positions' width/target/stop handles are axis-locked.
let cursorEl = null;
let cursorOrig = '';
function setCursor(c) {
  if (!cursorEl) {
    // klinecharts sets its crosshair cursor on an ancestor of the main pane DOM node
    let e = chart?.getDom('candle_pane', 'main');
    while (e && !e.style.cursor) e = e.parentElement;
    cursorEl = e;
    cursorOrig = e?.style.cursor || '';
  }
  if (cursorEl) cursorEl.style.cursor = c || cursorOrig;
}
function handleCursor(overlay, idx) {
  if (overlay.name === 'tv_long') return idx === 1 ? 'ew-resize' : idx > 1 ? 'ns-resize' : 'move';
  // Pick the cursor from where the handle sits on the shape's bounding box:
  // corners get a diagonal, edge midpoints a horizontal/vertical arrow.
  const px = overlay.points.map((q) => chart.convertToPixel(q, { paneId: 'candle_pane' }));
  const me = px[idx];
  if (!me) return 'move';
  const xs = px.map((q) => q.x);
  const ys = px.map((q) => q.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const tol = 3;
  const side = (v, lo, hi) => (Math.abs(v - lo) <= tol ? -1 : Math.abs(v - hi) <= tol ? 1 : 0);
  const sx = x1 - x0 <= tol ? 0 : side(me.x, x0, x1);
  const sy = y1 - y0 <= tol ? 0 : side(me.y, y0, y1);
  if (sx && sy) return sx === sy ? 'nwse-resize' : 'nesw-resize';
  if (sx) return 'ew-resize';
  if (sy) return 'ns-resize';
  return 'move';
}

// klinecharts only reports hover per overlay, not per handle, so track the pointer against the handles.
const HANDLE_HIT = 9;
function trackHandles(el) {
  el.addEventListener('mousemove', (e) => {
    const o = hoverId && chart.getOverlayById(hoverId);
    if (!o || o.lock) return setCursor('');
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best = -1;
    let bd = HANDLE_HIT;
    o.points.forEach((p, i) => {
      const q = chart.convertToPixel(p, { paneId: 'candle_pane' });
      const d = Math.hypot(q.x - x, q.y - y);
      if (d <= bd) { bd = d; best = i; }
    });
    setCursor(best < 0 ? '' : handleCursor(o, best));
  });
}

function callbacks() {
  return {
    onDrawEnd: ({ overlay }) => {
      ids.add(overlay.id);
      progressId = null;
      if (overlay.name === 'tv_long') expandPosition(overlay);
      if (overlay.name === 'tv_rect') expandRect(overlay);
      const def = DEFS[activeKey];
      if (touchUI()) setTimeout(syncHandles, 0); // tap the shape to edit it
      else select(overlay.id);
      save();
      emit('drawend', { id: overlay.id, key: activeKey, openText: def?.openText });
      if (keepDrawing && activeKey) setTimeout(() => startTool(activeKey, null, true), 0);
      else { activeKey = null; emit('tool', null); }
      return true;
    },
    // Touch has no hover, so tapping or dragging a drawing is what selects it.
    onClick: ({ overlay }) => { if (!progressId) select(overlay.id); return false; },
    onPressedMoveStart: ({ overlay }) => {
      overlayDrag = true;
      select(overlay.id);
      dragStart = overlay.points.map((q) => ({ ...q }));
      const p = overlay.points;
      rectStart = overlay.name === 'tv_rect' && p.length === 8 ? { L: p[0].timestamp, R: p[1].timestamp, T: p[0].value, B: p[2].value } : null;
      return false;
    },
    onPressedMoveEnd: () => { overlayDrag = false; rectStart = null; dragStart = null; save(); emit('moved'); return true; },
    // klinecharts deletes the overlay on right-click unless this returns true; the context menu (chartsettings.js) handles it instead.
    onRightClick: () => true,
    onMouseEnter: ({ overlay }) => { hoverId = overlay.id; return false; },
    onMouseLeave: ({ overlay }) => {
      if (hoverId === overlay.id) hoverId = null;
      setCursor('');
      return false;
    },
    onRemoved: ({ overlay }) => {
      ids.delete(overlay.id);
      if (selectedId === overlay.id) { selectedId = null; emit('select', null); }
      return false;
    },
  };
}

export function init(c, o) {
  chart = c;
  trackHandles(chart.getDom('candle_pane', 'main'));
  opts = { ...o, getSelected: () => selectedId, getHover: () => hoverId };
  chart.setStyles({
    overlay: {
      point: { color: '#ffffff', borderColor: '#2962ff', borderSize: 2, radius: 5, activeColor: '#ffffff', activeBorderColor: '#2962ff', activeBorderSize: 3, activeRadius: 6 },
    },
  });
  // klinecharts maps timestamps past the last bar onto the last bar; extrapolate so drawings can live in the future.
  const store = chart.getChartStore();
  const tss = store.getTimeScaleStore();
  const toIdx = tss.timestampToDataIndex.bind(tss);
  const toTs = tss.dataIndexToTimestamp.bind(tss);
  tss.timestampToDataIndex = (t) => {
    const l = store.getDataList();
    const n = l.length;
    return n && t > l[n - 1].timestamp ? n - 1 + Math.round((t - l[n - 1].timestamp) / (curTf * 1000)) : toIdx(t);
  };
  tss.dataIndexToTimestamp = (i) => {
    const l = store.getDataList();
    const n = l.length;
    return n && i > n - 1 ? l[n - 1].timestamp + (i - (n - 1)) * curTf * 1000 : toTs(i);
  };
  chart.setMaxOffsetRightDistance(900);
  initYScale();
  initTouchPan();
  initTouchTimeScale();
  window.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') setTimeout(syncHandles, 60); }, true);
  const dom = chart.getDom();
  dom.addEventListener('pointerdown', (e) => {
    if (progressId) return;
    // A finger never hovers: forget any stale hover (tap / drag on a drawing selects it through its callbacks).
    if (e.pointerType === 'touch') hoverId = null;
    const hit = hoverId;
    queueMicrotask(() => select(hit));
  }, true);
}

// Touch: the library shows a drawing's move points while it thinks a mouse is over it, and a finger never
// "leaves". So keep the points in step with our own selection instead: only a tapped drawing has them.
const touchUI = () => matchMedia('(pointer: coarse), (max-width: 900px)').matches;
function syncHandles() {
  if (!touchUI() || progressId) return;
  const store = chart.getChartStore().getOverlayStore();
  const none = { paneId: '', instance: null, figureType: 0, figureKey: '', figureIndex: -1, attrsIndex: -1 };
  const sel = selectedId && chart.getOverlayById(selectedId);
  hoverId = null;
  store._hoverInstanceInfo = none;
  store._clickInstanceInfo = sel ? { paneId: PANE, instance: sel, figureType: 2, figureKey: '', figureIndex: 0, attrsIndex: 0 } : none;
  chart.getChartStore().getChart().updatePane(1);
}

export function select(id) {
  if (id === selectedId) return syncHandles();
  const prev = selectedId;
  selectedId = id && ids.has(id) ? id : null;
  if (prev) {
    const po = chart.getOverlayById(prev);
    if (po && po.name === 'tv_measure') chart.removeOverlay({ id: prev });
  }
  emit('select', selectedId);
  syncHandles();
}
export const getSelected = () => selectedId;
export const get = (id) => chart.getOverlayById(id);
export const edOfId = (id) => {
  const o = chart.getOverlayById(id);
  return o ? edOf(o) : null;
};

export function patch(id, p, { quiet = false } = {}) {
  const o = chart.getOverlayById(id);
  if (!o) return;
  const ed = { ...edOf(o), ...p, vis: { ...edOf(o).vis, ...(p.vis || {}) } };
  chart.overrideOverlay({ id, extendData: ed, styles: stylesOf(ed), lock: ed.locked || lockedAll });
  applyVisibility(id);
  if (!quiet) save();
  emit('change', id);
}
export function setPoints(id, points) {
  chart.overrideOverlay({ id, points });
  emit('change', id);
}
export function restoreState(id, snap) {
  chart.overrideOverlay({ id, points: snap.points, extendData: snap.ed, styles: stylesOf({ ...BASE, ...snap.ed }) });
  applyVisibility(id);
  emit('change', id);
}
export function remove(id) {
  chart.removeOverlay({ id });
  save();
}
export function removeAll() {
  [...ids].forEach((id) => chart.removeOverlay({ id }));
  select(null);
  save();
}
function spawn(s) {
  const nid = chart.createOverlay({
    name: s.name, mode: 'normal', lock: false,
    points: s.points.map((p) => ({ timestamp: p.timestamp, value: p.value })),
    extendData: { ...s.ed, locked: false }, styles: stylesOf({ ...BASE, ...s.ed, locked: false }), ...callbacks(),
  });
  if (nid) { ids.add(nid); applyVisibility(nid); select(nid); save(); }
}
export function clone(id) {
  const o = chart.getOverlayById(id);
  if (o) spawn(snapshot(o));
}
let clip = null;
export function copy(id) {
  const o = chart.getOverlayById(id);
  if (o) clip = snapshot(o);
}
export const canPaste = () => !!clip;
export function paste() {
  if (clip) spawn(clip);
}
export const isPosition = (id) => chart.getOverlayById(id)?.name === 'tv_long';
// Swap a long for a short (or back): mirror the target and stop around the entry.
export function reverse(id) {
  const o = chart.getOverlayById(id);
  if (!o || o.name !== 'tv_long') return;
  const e = o.points[0].value;
  const points = o.points.map((p, i) => ({ timestamp: p.timestamp, value: i >= 2 ? 2 * e - p.value : p.value }));
  const ed = { ...edOf(o), short: !edOf(o).short };
  chart.overrideOverlay({ id, points, extendData: ed, styles: stylesOf(ed) });
  applyVisibility(id);
  save();
  emit('change', id);
}
// Entry, direction and exit distances of a position drawing, for turning it into an order.
export function positionInfo(id) {
  const o = chart.getOverlayById(id);
  if (!o || o.name !== 'tv_long') return null;
  const e = o.points[0].value;
  const long = !edOf(o).short;
  return { entry: e, side: long ? 'buy' : 'sell', tpPts: Math.abs(o.points[2].value - e), slPts: Math.abs(o.points[3].value - e) };
}
export function order(id, front) {
  chart.overrideOverlay({ id, zLevel: front ? ++zTop : 0 });
  save();
}
export function setHidden(v) {
  hiddenAll = v;
  ids.forEach(applyVisibility);
  if (v) select(null);
}
export const isHidden = () => hiddenAll;
export function setLockedAll(v) {
  lockedAll = v;
  ids.forEach((id) => {
    const o = chart.getOverlayById(id);
    if (o) chart.overrideOverlay({ id, lock: v || edOf(o).locked });
  });
}
export const isLockedAll = () => lockedAll;
export function setMagnet(m) { magnetMode = m; }
export const getMagnet = () => magnetMode;
export function setKeep(v) { keepDrawing = v; }
export const getKeep = () => keepDrawing;
export const getActive = () => activeKey;

export function cancelTool() {
  if (progressId) { chart.removeOverlay({ id: progressId }); progressId = null; }
  if (activeKey) { activeKey = null; emit('tool', null); }
}

export function startTool(key, extra, silent) {
  const def = DEFS[key];
  if (!def || def.free) return;
  if (progressId) { chart.removeOverlay({ id: progressId }); progressId = null; }
  if (hiddenAll) setHidden(false);
  const ed = { ...BASE, ...def.ed, ...defaultFor(key), ...(extra || {}), key };
  select(null);
  activeKey = key;
  progressId = chart.createOverlay({
    name: def.ov, mode: magnetMode === 'normal' ? 'normal' : magnetMode, lock: false,
    extendData: ed, styles: stylesOf(ed), ...callbacks(),
  });
  if (!silent) emit('tool', key);
}

// freehand strokes: pts are {x,y} pixels relative to the chart root
export function addBrush(key, pxs) {
  const def = DEFS[key];
  if (!def || pxs.length < 2) return;
  const P = chart.convertFromPixel(pxs, { paneId: PANE, absolute: true });
  const a = chart.convertToPixel({ timestamp: P[0].timestamp, value: P[0].value }, { paneId: PANE });
  const bar = chart.getBarSpace();
  const rel = P.map((p, i) => [Math.round(((pxs[i].x - a.x) / bar) * 100) / 100, p.value - P[0].value]);
  const ed = { ...BASE, ...def.ed, ...defaultFor(key), rel, key };
  const id = chart.createOverlay({
    name: def.ov, mode: 'normal', lock: false,
    points: [{ timestamp: P[0].timestamp, value: P[0].value }],
    extendData: ed, styles: stylesOf(ed), ...callbacks(),
  });
  if (id) { ids.add(id); select(id); save(); }
  activeKey = null;
  emit('tool', null);
}

export function restore() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { /* ignore */ }
  list.forEach((s) => {
    const ed = { ...BASE, ...s.ed };
    const id = chart.createOverlay({
      name: s.name, mode: 'normal', lock: ed.locked, points: s.points, zLevel: s.z,
      extendData: ed, styles: stylesOf(ed), ...callbacks(),
    });
    if (id) {
      ids.add(id);
      if (s.name === 'tv_rect') expandRect(chart.getOverlayById(id));
      applyVisibility(id);
    }
  });
}
export const count = () => ids.size;
export const curTfSec = () => curTf;
export const tz = () => opts.getTz?.() || 'UTC';

// ---------- per-tool defaults ----------
const DEF_KEY = 'nq-replay-drawing-defaults-v1';
export function defaultFor(key, withBase) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(DEF_KEY)) || {}; } catch { /* ignore */ }
  const own = all[key] || {};
  return withBase ? { ...BASE, ...DEFS[key]?.ed, ...own, text: undefined, key: undefined } : own;
}
export function saveDefault(key, fields) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(DEF_KEY)) || {}; } catch { /* ignore */ }
  all[key] = fields;
  try { localStorage.setItem(DEF_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

// ---------- price (y) axis scaling ----------
// Drag the price axis to scale it, wheel over it to zoom around the cursor, double-click to go back to auto-fit.
let autoBtnCb = () => {};
export const onAutoChange = (f) => { autoBtnCb = f; };
function yAxis() { return chart.getDrawPaneById(PANE).getAxisComponent(); }
function setYRange(from, to) {
  if (to - from < 0.5) return;
  yAxis().setRange({ from, to, range: to - from, realFrom: from, realTo: to, realRange: to - from });
  chart.resize();
  autoBtnCb(false);
}
export function setYAuto() {
  yAxis().setAutoCalcTickFlag(true);
  chart.resize();
  autoBtnCb(true);
}
export const isYAuto = () => yAxis().getAutoCalcTickFlag();
export function zoomY(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const pad = (hi - lo) * 0.05 || 1;
  setYRange(lo - pad, hi + pad);
}
function initYScale() {
  const el = chart.getDrawPaneById(PANE).getYAxisWidget().getContainer();
  el.style.touchAction = 'none';
  const scale = (f, anchorFrac) => {
    const r = yAxis().getRange();
    const anchor = r.from + (r.to - r.from) * anchorFrac;
    setYRange(anchor - (anchor - r.from) * f, anchor + (r.to - anchor) * f);
  };
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    drag = { y: e.clientY };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    drag.y = e.clientY;
    // Finger: swipe up makes the candles taller, swipe down makes them shorter. Mouse keeps the chart's usual direction.
    scale(Math.exp((e.pointerType === 'touch' ? dy : -dy) * 0.006), 0.5);
  });
  const end = () => { drag = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', setYAuto);
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const h = el.getBoundingClientRect();
    scale(Math.exp(e.deltaY * 0.0015), 1 - (e.clientY - h.top) / h.height);
  }, { passive: false, capture: true });
}

// Touch: the chart library only scrolls sideways with a finger, so add up/down movement for free camera panning.
// It turns price auto-fit off; the "auto" button (or a double tap on the price scale) turns it back on.
function initTouchPan() {
  const el = chart.getDrawPaneById(PANE).getMainWidget().getContainer();
  el.style.touchAction = 'none';
  const fingers = new Set();
  let pan = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    fingers.add(e.pointerId);
    // Not while drawing, dragging a drawing, or pinching.
    pan = fingers.size === 1 && !progressId && !hoverId ? { x: e.clientX, y: e.clientY, on: false } : null;
  }, true);
  el.addEventListener('pointermove', (e) => {
    if (!pan || overlayDrag || e.pointerType !== 'touch') return;
    if (!pan.on) {
      const dx = Math.abs(e.clientX - pan.x);
      const dy = Math.abs(e.clientY - pan.y);
      // A mostly sideways swipe stays a normal time scroll with auto-fit kept.
      if (dy < 10 || dy < dx * 0.6) return;
      pan.on = true;
      pan.y = e.clientY;
      return;
    }
    const d = e.clientY - pan.y;
    pan.y = e.clientY;
    const r = yAxis().getRange();
    const shift = ((r.to - r.from) * d) / el.clientHeight;
    setYRange(r.from + shift, r.to + shift);
  }, true);
  const end = (e) => {
    fingers.delete(e.pointerId);
    pan = null;
    overlayDrag = false;
  };
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
}

// Touch: drag the time axis to widen or narrow the candles (the library only does this with a mouse).
function initTouchTimeScale() {
  const el = chart.getDrawPaneById('x_axis_pane').getMainWidget().getContainer();
  el.style.touchAction = 'none';
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    drag = { x: e.clientX };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerType !== 'touch') return;
    const dx = e.clientX - drag.x;
    drag.x = e.clientX;
    // Drag left = zoom in, drag right = zoom out. The newest candle stays where it is.
    // setBarSpace keeps the right-hand offset counted in bars, so the latest candles stay on screen.
    if (dx) chart.setBarSpace(Math.min(50, Math.max(1, chart.getBarSpace() * Math.exp(-dx * 0.006))));
  });
  const end = () => { drag = null; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

export const pointValue = () => opts.getPointValue?.() ?? 20;
export const getHover = () => hoverId;
