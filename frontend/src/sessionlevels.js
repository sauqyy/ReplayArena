// "Session levels" chart indicator: previous day high / low, Asia high / low, London high / low and the
// New York AM open. Session times come from the session list (New York time). Levels run until 17:00.
// A high or low that gets swept (price trades beyond it) is taken off the chart for that day.
// Only bars already revealed are used, so nothing from the future shows during replay.
import { registerIndicator } from 'klinecharts';
import { MARKET_SESSIONS, sessionLength } from './marketsessions.js';

export const SESSION_LEVELS = 'Session levels';

const MAX_TF_MIN = 30; // on longer candles the session edges no longer line up, so nothing is drawn
const DAY_START = 18 * 60; // the futures day rolls at 18:00 New York

const LEVELS = [
  { key: 'pdH', label: 'PD H', color: '#e0e3eb', dash: [6, 4] },
  { key: 'pdL', label: 'PD L', color: '#e0e3eb', dash: [6, 4] },
  { key: 'asiaH', label: 'Asia H', color: '#b98cff' },
  { key: 'asiaL', label: 'Asia L', color: '#b98cff' },
  { key: 'lonH', label: 'London H', color: '#4fa8ff' },
  { key: 'lonL', label: 'London L', color: '#4fa8ff' },
  { key: 'nyO', label: 'NY AM open', color: '#f7a600' },
];

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});
const cache = new Map(); // timestamp -> { day, rel }; the indicator recalculates on every new tick

// Trading day id and minutes elapsed since it began (18:00 New York).
function clock(ms) {
  let v = cache.get(ms);
  if (!v) {
    const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, +x.value]));
    const min = p.hour * 60 + p.minute;
    const rel = (min - DAY_START + 1440) % 1440;
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + (min >= DAY_START ? 1 : 0)));
    v = { day: d.getTime(), rel };
    if (cache.size > 100000) cache.clear();
    cache.set(ms, v);
  }
  return v;
}

function windows() {
  const get = (id, h, m, dur) => {
    const s = MARKET_SESSIONS.find((x) => x.id === id) ?? { h, m, dur };
    const from = (s.h * 60 + s.m - DAY_START + 1440) % 1440;
    return { from, to: from + sessionLength(s) };
  };
  return { asia: get('asia', 20, 0, 240), london: get('london', 2, 0, 180), ny: get('ny', 9, 30, 90) };
}

function calc(list) {
  if (list.length < 2) return list.map(() => ({}));
  let tfMin = Infinity;
  for (let i = Math.max(1, list.length - 50); i < list.length; i++) tfMin = Math.min(tfMin, (list[i].timestamp - list[i - 1].timestamp) / 60000);
  if (tfMin > MAX_TF_MIN) return list.map(() => ({}));
  const w = windows();
  const first = clock(list[0].timestamp);
  const rows = [];
  let day = null;
  let lv = {};
  let swept = new Set();
  let from = 0; // first row of the current day
  let today = null; // { hi, lo } of the current day
  let prev = null; // the same for the previous day, only when it was loaded from its start
  let fromStart = false;
  // A swept level disappears for the whole day it was swept on.
  const dropSwept = () => {
    for (let i = from; i < rows.length; i++) for (const key of swept) delete rows[i][key];
  };
  for (const k of list) {
    const c = clock(k.timestamp);
    if (c.day !== day) {
      dropSwept();
      prev = fromStart ? today : null;
      day = c.day;
      from = rows.length;
      lv = prev ? { pdH: prev.hi, pdL: prev.lo } : {};
      swept = new Set();
      today = { hi: -Infinity, lo: Infinity };
      fromStart = c.day !== first.day || first.rel <= tfMin;
    }
    today.hi = Math.max(today.hi, k.high);
    today.lo = Math.min(today.lo, k.low);
    // If the loaded history starts after a session began, its high / low would be wrong: skip that session.
    const whole = (s) => c.day !== first.day || first.rel <= s.from;
    const range = (s, hi, lo) => {
      if (c.rel >= s.from && c.rel < s.to && whole(s)) {
        lv[hi] = lv[hi] === undefined ? k.high : Math.max(lv[hi], k.high);
        lv[lo] = lv[lo] === undefined ? k.low : Math.min(lv[lo], k.low);
      }
    };
    range(w.asia, 'asiaH', 'asiaL');
    range(w.london, 'lonH', 'lonL');
    if (lv.nyO === undefined && c.rel >= w.ny.from && c.rel < w.ny.to && whole(w.ny)) lv.nyO = k.open;
    // Sweeps: the previous day's levels can go any time, a session's only once that session is over.
    const sweep = (hi, lo) => {
      if (k.high > lv[hi]) swept.add(hi);
      if (k.low < lv[lo]) swept.add(lo);
    };
    sweep('pdH', 'pdL');
    if (c.rel >= w.asia.to) sweep('asiaH', 'asiaL');
    if (c.rel >= w.london.to) sweep('lonH', 'lonL');
    rows.push({ ...lv });
  }
  dropSwept();
  return rows;
}

// Flat segments per candle (no slanted joins between days), with a name at the right end of each line.
function draw({ ctx, indicator, visibleRange, barSpace, xAxis, yAxis }) {
  const data = indicator.result;
  const half = barSpace.bar / 2;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.font = '600 10px -apple-system, "Trebuchet MS", sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  for (const { key, label, color, dash } of LEVELS) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.setLineDash(dash ?? []);
    let end = null; // right end of the newest visible segment
    ctx.beginPath();
    for (let i = Math.max(0, visibleRange.from); i < Math.min(data.length, visibleRange.to); i++) {
      const v = data[i]?.[key];
      if (v === undefined) continue;
      const x = xAxis.convertToPixel(i);
      const y = Math.round(yAxis.convertToPixel(v)) + 0.5;
      ctx.moveTo(x - half, y);
      ctx.lineTo(x + half, y);
      end = { x: x + half, y };
    }
    ctx.stroke();
    if (end) ctx.fillText(label, end.x, end.y - 1);
  }
  ctx.restore();
  return true; // skip the library's own line drawing
}

registerIndicator({
  name: SESSION_LEVELS,
  shortName: 'Sessions',
  series: 'price',
  precision: 2,
  figures: LEVELS.map((l) => ({ key: l.key, title: `${l.label}: `, type: 'line', styles: () => ({ color: l.color }) })),
  calc,
  draw,
  // Legend: list only the levels that exist on the hovered candle (swept ones are left out).
  createTooltipDataSource: ({ indicator, crosshair }) => {
    const row = indicator.result[crosshair.dataIndex ?? indicator.result.length - 1] ?? {};
    return {
      name: 'Sessions',
      calcParamsText: '',
      icons: [],
      values: LEVELS.filter((l) => row[l.key] !== undefined).map((l) => ({
        title: { text: `${l.label}: `, color: l.color },
        value: { text: row[l.key].toFixed(2), color: l.color },
      })),
    };
  },
});
