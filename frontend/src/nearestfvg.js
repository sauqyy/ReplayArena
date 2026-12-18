// "Nearest FVG" chart indicator: the closest untouched 5m and 15m fair value gap to price.
// A gap counts as untouched while no later price (completed 5m / 15m bars and the chart's own candles) has
// traded into it. Only completed higher timeframe bars are used, so nothing from the future shows in replay.
import { registerIndicator } from 'klinecharts';

export const NEAREST_FVG = 'Nearest FVG';

const TFS = [
  { tf: 300, name: '5m', color: '38, 198, 218' },
  { tf: 900, name: '15m', color: '171, 71, 188' },
];
const LIMIT = 600; // bars kept per timeframe
const SCAN = 400; // newest bars searched for gaps

const store = new Map(); // tf -> { rows, from, to } in epoch seconds
let source = null;
let onLoaded = () => {};
let clock = () => 0; // replay time in epoch seconds: the end of the last revealed bar
let busy = false;
let model = [];

export function setFvgSource(fetchBars, refresh, now) {
  source = fetchBars;
  onLoaded = refresh;
  clock = now;
}

// Reload when the replay moves outside what is loaded (a long step or a jump to another date).
function want(now) {
  if (!source || busy) return;
  const stale = TFS.some(({ tf }) => {
    const s = store.get(tf);
    return !s || now < s.from + (s.to - s.from) * 0.25 || now > s.to - 3600;
  });
  if (!stale) return;
  busy = true;
  const end = now + 12 * 3600;
  Promise.all(TFS.map(({ tf }) => source(tf, end, LIMIT).then((rows) => store.set(tf, { rows, from: end - LIMIT * tf, to: end }))))
    .then(onLoaded)
    .catch(() => {})
    .finally(() => { busy = false; });
}

function build(list) {
  const n = list.length;
  if (n < 2) return [];
  let step = Infinity;
  for (let i = Math.max(1, n - 20); i < n; i++) step = Math.min(step, (list[i].timestamp - list[i - 1].timestamp) / 1000);
  // A chart candle can still be forming (e.g. 30m), so a higher timeframe bar only counts once replay time has reached its end.
  const now = clock() || list[n - 1].timestamp / 1000 + step;
  const price = list[n - 1].close;
  want(now);

  // lowest low / highest high from each chart candle to the end
  const cLow = new Array(n + 1).fill(Infinity);
  const cHigh = new Array(n + 1).fill(-Infinity);
  for (let i = n - 1; i >= 0; i--) { cLow[i] = Math.min(cLow[i + 1], list[i].low); cHigh[i] = Math.max(cHigh[i + 1], list[i].high); }
  const firstAfter = (sec) => { // first chart candle starting at or after sec
    let lo = 0;
    let hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].timestamp / 1000 < sec) lo = mid + 1; else hi = mid; }
    return lo;
  };

  const out = [];
  for (const { tf, name, color } of TFS) {
    const s = store.get(tf);
    if (!s) continue;
    const bars = s.rows.filter((r) => r.t + tf <= now).slice(-SCAN);
    const m = bars.length;
    const bLow = new Array(m + 1).fill(Infinity);
    const bHigh = new Array(m + 1).fill(-Infinity);
    for (let i = m - 1; i >= 0; i--) { bLow[i] = Math.min(bLow[i + 1], bars[i].l); bHigh[i] = Math.max(bHigh[i + 1], bars[i].h); }
    let best = null;
    for (let i = 2; i < m; i++) {
      const a = bars[i - 2];
      const c = bars[i];
      const bull = c.l > a.h;
      const bear = c.h < a.l;
      if (!bull && !bear) continue;
      const top = bull ? c.l : a.l;
      const bot = bull ? a.h : c.h;
      const k = firstAfter(c.t + tf);
      const touched = bull ? Math.min(bLow[i + 1], cLow[k]) <= top : Math.max(bHigh[i + 1], cHigh[k]) >= bot;
      if (touched) continue;
      const dist = bull ? price - top : bot - price;
      if (!best || Math.abs(dist) < best.dist) best = { name, color, bull, top, bot, t0: a.t, dist: Math.abs(dist) };
    }
    if (best) out.push(best);
  }
  return out;
}

function draw({ ctx, xAxis, yAxis, bounding, indicator }) {
  const list = indicator.result.length ? model : [];
  if (!list.length) return true;
  ctx.save();
  ctx.font = '600 10px -apple-system, "Trebuchet MS", sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  const right = bounding.width;
  for (const g of list) {
    const x0 = Math.max(0, g.x ?? 0);
    const y1 = yAxis.convertToPixel(g.top);
    const y2 = yAxis.convertToPixel(g.bot);
    ctx.fillStyle = `rgba(${g.color}, 0.16)`;
    ctx.fillRect(x0, y1, right - x0, y2 - y1);
    ctx.strokeStyle = `rgba(${g.color}, 0.85)`;
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const y of [y1, y2]) { ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(right, Math.round(y) + 0.5); }
    ctx.stroke();
    ctx.fillStyle = `rgb(${g.color})`;
    ctx.fillText(`${g.name} ${g.bull ? 'bullish' : 'bearish'} FVG`, right - 6, Math.min(y1, y2) - 1);
  }
  ctx.restore();
  return true;
}

registerIndicator({
  name: NEAREST_FVG,
  shortName: NEAREST_FVG,
  series: 'price',
  precision: 2,
  calcParams: [0],
  figures: [],
  calc: (list) => {
    model = build(list);
    const n = list.length;
    // pixel start of each gap: the candle where it formed, or the left edge when the chart starts after it
    model.forEach((g) => {
      let lo = 0;
      let hi = n;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].timestamp / 1000 < g.t0) lo = mid + 1; else hi = mid; }
      g.idx = lo < n && lo > 0 ? lo : lo === 0 ? -1 : n - 1;
    });
    return list.map(() => ({}));
  },
  draw: (p) => {
    for (const g of model) g.x = g.idx < 0 ? 0 : p.xAxis.convertToPixel(g.idx);
    return draw(p);
  },
  createTooltipDataSource: () => ({ name: NEAREST_FVG, calcParamsText: '', icons: [], values: [] }),
});
