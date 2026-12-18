import './gpucanvas.js'; // before the chart makes its canvases
import { init, registerIndicator } from 'klinecharts';
import './style.css';
import './tv.css';
import './orders.css';
import './tvtheme.css';
import './journal.css';
import './dashboard.css';
import './dropdown.js';
import { makeMovable } from './movable.js';
import { SESSION_LEVELS, setDailySource } from './sessionlevels.js';
import { initTouchDraw } from './touchdraw.js';
import * as Journal from './journal.js';
import { initOrderTools } from './ordertools.js';
import * as Draw from './drawings.js';
import { initToolbar } from './drawtoolbar.js';
import { initChartBar } from './chartbar.js';
import { initFutureAxis } from './futureaxis.js';
import { initChartSettings, refreshWatermark, openSettings } from './chartsettings.js';
import { openDrawingDialog } from './drawtoolbar.js';
import { Broker, roundTick } from './trading.js';
import { renderDashboard } from './dashboard.js';
import { money, cls } from './format.js';
import * as Sessions from './sessions.js';
import { DB_BASE } from './journal.js';
import { MARKET_SESSIONS, sessionOpen, openSessionEditor, sessionLength } from './marketsessions.js';
import { createPlan, BUFFER_CANDLES } from './sessionplan.js';
import { setupRace } from './race/race.js';
import { NEAREST_FVG, setFvgSource } from './nearestfvg.js';

const $ = (id) => document.getElementById(id);
const RACE = window.__race; // set by boot.js when this page is a race
const TF = { '15s': 15, '30s': 30, '1m': 60, '2m': 120, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1D': 86400 };
// Replay speed = seconds of market time per real second.
const SPEEDS = { '1s': 1, '5s': 5, '15s': 15, '30s': 30, '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 };
const DAY_ORIGIN = 22 * 3600; // must match the backend's daily bucket origin
const BASE_KEY = 'nq-replay-session-v1';
const KEY = Sessions.scoped(BASE_KEY);
const DEFAULT_START = Date.UTC(2025, 0, 6, 14, 30) / 1000;

const broker = new Broker();
const sim = { base: [], idx: 0, res: '1s', resSec: 1, loadedEnd: 0, cur: null, nowT: 0 };
let meta;
let tfKey = '5m';
let tz = 'UTC';
let speed = 5;
let mult = 1; // slider multiplier applied on top of the selected speed
let playing = false;
let timer = null;
let acc = 0;
let lastTick = 0;
let busy = false;
let loading = Promise.resolve();
let pendingEvents = [];

// ---------- helpers ----------
async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
const toRows = (c) => c.t.map((t, i) => ({ t, o: c.o[i], h: c.h[i], l: c.l[i], c: c.c[i], v: c.v[i] }));
const toK = (b) => ({ timestamp: b.t * 1000, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
const bucket = (t, tf) => (tf === 86400 ? Math.floor((t - DAY_ORIGIN) / 86400) * 86400 + DAY_ORIGIN : Math.floor(t / tf) * tf);
const fmtTime = (t) =>
  new Date(t * 1000).toLocaleString('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

function lowerBound(arr, t) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function aggregate(base, upto, tf) {
  const out = [];
  for (let i = 0; i < upto; i++) {
    const b = base[i];
    const bk = bucket(b.t, tf);
    const last = out[out.length - 1];
    if (last && last.t === bk) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else out.push({ t: bk, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
  }
  return out;
}

// ---------- chart ----------
registerIndicator({
  name: 'VWAP',
  shortName: 'VWAP',
  series: 'price',
  precision: 2,
  figures: [{ key: 'vwap', title: 'VWAP: ', type: 'line' }],
  calc: (list) => {
    let pv = 0;
    let vol = 0;
    let day = null;
    return list.map((k) => {
      const d = Math.floor((k.timestamp / 1000 - DAY_ORIGIN) / 86400);
      if (d !== day) {
        day = d;
        pv = 0;
        vol = 0;
      }
      pv += ((k.high + k.low + k.close) / 3) * (k.volume || 0);
      vol += k.volume || 0;
      return { vwap: vol ? pv / vol : undefined };
    });
  },
});

const GRID = 'rgba(255, 255, 255, 0.05)';
const AXIS = '#8a90a2';
const chart = init('chart', {
  styles: {
    grid: { horizontal: { color: GRID }, vertical: { color: GRID } },
    candle: {
      bar: {
        upColor: '#26a69a', downColor: '#ef5350', noChangeColor: '#8a90a2',
        upBorderColor: '#26a69a', downBorderColor: '#ef5350', noChangeBorderColor: '#8a90a2',
        upWickColor: '#26a69a', downWickColor: '#ef5350', noChangeWickColor: '#8a90a2',
      },
    },
    xAxis: { axisLine: { color: 'rgba(255,255,255,0.1)' }, tickLine: { color: 'rgba(255,255,255,0.1)' }, tickText: { color: AXIS } },
    yAxis: { axisLine: { color: 'rgba(255,255,255,0.1)' }, tickLine: { color: 'rgba(255,255,255,0.1)' }, tickText: { color: AXIS } },
    separator: { color: 'rgba(255,255,255,0.1)' },
  },
});
chart.setPriceVolumePrecision(2, 0);
let fvgVersion = 0;
setFvgSource(
  async (tf, end, limit) => toRows(await api(`/api/bars?tf=${tf}&end=${Math.floor(end)}&limit=${limit}`)),
  () => chart.overrideIndicator({ name: NEAREST_FVG, calcParams: [++fvgVersion] }, 'candle_pane'),
  () => sim.nowT,
);
let levelsVersion = 0;
setDailySource(
  async (end, limit) => toRows(await api(`/api/bars?tf=86400&end=${end}&limit=${limit}`)),
  () => chart.overrideIndicator({ name: SESSION_LEVELS, calcParams: [++levelsVersion] }, 'candle_pane'),
);
chart.setTimezone(tz);
initFutureAxis(chart, () => tz);
new ResizeObserver(() => chart.resize()).observe($('chart'));

chart.setLoadDataCallback(async ({ type, data, callback }) => {
  if (type !== 'forward' || !data) return callback([], false);
  try {
    const h = await api(`/api/bars?tf=${TF[tfKey]}&end=${Math.floor(data.timestamp / 1000)}&limit=500`);
    const list = toRows(h).map(toK);
    callback(list, list.length >= 500);
  } catch {
    callback([], false);
  }
});

// ---------- replay engine ----------
function maxEnd() {
  return sim.res === '1s' ? meta.max_1s : meta.max_1m;
}

function doEnsure(min) {
  return (async () => {
    const chunk = sim.res === '1s' ? 86400 : 5 * 86400;
    while (sim.base.length - sim.idx < min) {
      if (sim.loadedEnd > maxEnd()) return false;
      const start = sim.loadedEnd;
      const w = await api(`/api/base?start=${start}&end=${start + chunk}&res=${sim.res}`);
      sim.base = sim.base.concat(toRows(w));
      sim.loadedEnd = start + chunk;
    }
    return true;
  })();
}
// Serialized so concurrent callers never fetch the same chunk twice.
function ensureAhead(min) {
  loading = loading.then(() => doEnsure(min));
  return loading;
}

// Transition indicator: sweeping bar + dimmed chart + label. Held >= 350ms so quick loads still read as a switch.
let busyShown = 0;
let busyTimer = 0;
function showBusy(label) {
  clearTimeout(busyTimer);
  busyShown = performance.now();
  $('switching-label').textContent = label;
  $('switching').classList.add('on');
}
function hideBusy() {
  const wait = Math.max(0, 350 - (performance.now() - busyShown));
  clearTimeout(busyTimer);
  busyTimer = setTimeout(() => $('switching').classList.remove('on'), wait);
}

async function startAt(ts, label = 'Jumping…') {
  showBusy(label);
  try {
    await startAtInner(ts);
  } finally {
    hideBusy();
  }
}

async function startAtInner(ts) {
  pause();
  const gen = ++startGen;
  sim.res = ts >= meta.min_1s ? '1s' : '1m';
  sim.resSec = sim.res === '1s' ? 1 : 60;
  if (TF[tfKey] < 60 && sim.res === '1m') {
    tfKey = '1m';
    toast('15s / 30s need 1-second data (from Jul 2024); switched to 1m');
  }
  const tf = TF[tfKey];
  ts = Math.min(Math.max(ts, meta.min_1m + 7 * 86400), meta.max_1m - 3600);
  ts = Math.floor(ts / sim.resSec) * sim.resSec;
  const b0 = bucket(ts, tf);
  const end = Math.min(b0 + 5 * 86400, ts + (sim.res === '1s' ? 86400 : 5 * 86400));
  const [hist, win] = await Promise.all([
    api(`/api/bars?tf=${tf}&end=${b0}&limit=${Math.min(5000, Math.max(600, Math.ceil((50 * 3600) / tf)))}`),
    api(`/api/base?start=${b0}&end=${end}&res=${sim.res}`),
  ]);
  if (gen !== startGen) return; // a newer jump superseded this one
  sim.base = toRows(win);
  sim.loadedEnd = end;
  sim.idx = lowerBound(sim.base, ts);
  const played = aggregate(sim.base, sim.idx, tf);
  sim.cur = played.length ? played[played.length - 1] : null;
  sim.nowT = ts;
  const list = toRows(hist).concat(played).map(toK);
  chart.applyNewData(list, true);
  chart.scrollToRealTime();
  if (list.length) {
    broker.last = list[list.length - 1].close;
    broker.now = ts;
  }
  syncSpeedOptions();
  renderTfs();
  Draw.setTimeframe(tf);
  refreshWatermark();
  syncOverlays();
  updateUI();
  save();
}
let startGen = 0;

// 1-minute data cannot play slower than one bar per second: turn off the sub-minute speeds.
function syncSpeedOptions() {
  const sp = $('speed');
  if (!sp) return;
  [...sp.options].forEach((o) => { o.disabled = Number(o.value) < sim.resSec; });
  if (speed < sim.resSec) {
    speed = sim.resSec;
    sp.value = speed;
    acc = 0;
    toast('Before Jul 2024 only 1-minute data exists, so the slowest speed is 1m');
  }
}

function reveal(b) {
  const tf = TF[tfKey];
  const bk = bucket(b.t, tf);
  const c = sim.cur;
  if (c && c.t === bk) {
    c.h = Math.max(c.h, b.h);
    c.l = Math.min(c.l, b.l);
    c.c = b.c;
    c.v += b.v;
  } else {
    if (c) chart.updateData(toK(c)); // finalize the candle we're leaving
    sim.cur = { t: bk, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
  }
  sim.nowT = b.t + sim.resSec;
  const ev = broker.process(b);
  if (ev.length) pendingEvents.push(...ev);
}

function flush() {
  if (sim.cur) chart.updateData(toK(sim.cur));
  if (pendingEvents.length) {
    toast(pendingEvents.join(' · '));
    pendingEvents = [];
    syncOverlays();
    save();
  }
  updateUI();
}

async function advance(n, completeCandle = false, align = 0) {
  if (busy) return;
  busy = true;
  try {
    // Aligned step: land on the next multiple of the unit (15:18:05 + 30s -> 15:18:30, not 15:18:35).
    if (align > 1 && sim.nowT) {
      const until = (Math.floor(sim.nowT / align) + 1) * align;
      while (sim.nowT < until) {
        if (sim.idx >= sim.base.length && !(await ensureAhead(1))) {
          pause();
          toast('End of data');
          break;
        }
        reveal(sim.base[sim.idx]);
        sim.idx++;
      }
      flush();
      busy = false;
      await plan.check();
      return;
    }
    // Skip runs to the end of the current unit picked in the speed dropdown (e.g. 1m), whatever the chart timeframe.
    const tf = completeCandle ? Math.max(speed, sim.resSec) : TF[tfKey];
    let target = null;
    if (completeCandle) {
      if (!(await ensureAhead(1))) return toast('End of data');
      target = bucket(sim.base[sim.idx].t, tf);
    }
    let count = 0;
    while (completeCandle || count < n) {
      if (sim.idx >= sim.base.length && !(await ensureAhead(1))) {
        pause();
        toast('End of data');
        break;
      }
      const b = sim.base[sim.idx];
      if (completeCandle && bucket(b.t, tf) !== target) break;
      reveal(b);
      sim.idx++;
      count++;
    }
    flush();
  } finally {
    busy = false;
  }
  await plan.check();
}

function tick() {
  const now = performance.now();
  acc += ((Math.max(speed, sim.resSec) * mult / sim.resSec) * (now - lastTick)) / 1000; // base bars to reveal
  lastTick = now;
  if (busy) return;
  const n = Math.floor(acc);
  if (n >= 1) {
    acc -= n;
    advance(Math.min(n, 5000));
  }
  const low = sim.res === '1s' ? 30000 : 1500;
  if (sim.base.length - sim.idx < low) ensureAhead(low * 2);
}

const ICON_PLAY = '<svg viewBox="0 0 18 18" width="18" height="18" fill="currentColor"><path d="M4.5 2.8v12.4L15 9z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 18 18" width="18" height="18" fill="currentColor"><rect x="4" y="3" width="3.6" height="12" rx=".8"/><rect x="10.4" y="3" width="3.6" height="12" rx=".8"/></svg>';
function play() {
  if (playing) return;
  playing = true;
  $('btn-play').innerHTML = ICON_PAUSE;
  lastTick = performance.now();
  acc = 0;
  timer = setInterval(tick, 50);
}
function pause() {
  if (!playing) return;
  playing = false;
  clearInterval(timer);
  $('btn-play').innerHTML = ICON_PLAY;
  save();
}

// ---------- overlays for position / orders ----------
const tradeOverlayIds = new Set();
function tradeLine(id, price, color, label = true) {
  const last = chart.getDataList().at(-1);
  if (!last) return;
  tradeOverlayIds.add(id);
  chart.createOverlay({
    name: 'priceLine',
    id,
    lock: true,
    points: [{ timestamp: last.timestamp, value: price }],
    styles: {
      line: { color, style: 'dashed', size: 1, dashedValue: [6, 4] },
      // size 0 hides the library's price box on the line
      text: label ? { color: '#fff', backgroundColor: color, borderColor: color } : { size: 0, color: 'transparent', backgroundColor: 'transparent', borderColor: 'transparent', borderSize: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 },
    },
  });
}
let showTradeLines = true;
function syncOverlays() {
  tradeOverlayIds.forEach((id) => chart.removeOverlay({ id }));
  tradeOverlayIds.clear();
  const p = showTradeLines ? broker.pos : null;
  if (p) {
    tradeLine('t-entry', p.avg, '#f5a623', false);
    if (p.sl != null) tradeLine('t-sl', p.sl, '#ef5350');
    if (p.tp != null) tradeLine('t-tp', p.tp, '#26a69a');
  }
  if (showTradeLines) broker.orders.forEach((o) => tradeLine(`t-o${o.id}`, o.price, '#8a90a2'));
  renderPositions();
  captureEntry();
}

// ---------- UI ----------
// Slide a highlight pill under a button. `instant` skips the transition (first paint).
function movePill(pill, btn, instant = false) {
  if (!btn) return;
  if (instant) pill.style.transition = 'none';
  pill.style.width = `${btn.offsetWidth}px`;
  pill.style.transform = `translateX(${btn.offsetLeft}px)`;
  pill.classList.add('on');
  if (instant) {
    pill.getBoundingClientRect(); // flush so the next change animates
    pill.style.transition = '';
  }
}

// Buttons are built once so the selection pill can glide between timeframes.
function renderTfs() {
  const el = $('tfs');
  const moreTf = $('more-tf');
  if (moreTf) moreTf.textContent = tfKey;
  const first = !el.firstChild;
  if (first) {
    el.innerHTML = '<span class="pill sel"></span><span class="pill hov"></span>';
    for (const k of Object.keys(TF)) {
      const b = document.createElement('button');
      b.textContent = k;
      b.dataset.tf = k;
      b.onclick = () => {
        if (k === tfKey) return;
        tfKey = k;
        startAt(sim.nowT, `Switching to ${k}…`);
      };
      b.onmouseenter = () => {
        if (!b.disabled) movePill(el.querySelector('.hov'), b);
      };
      el.appendChild(b);
    }
    el.onmouseleave = () => el.querySelector('.hov').classList.remove('on');
  }
  el.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tf === tfKey);
    b.disabled = TF[b.dataset.tf] < 60 && sim.res === '1m';
    b.title = b.disabled ? 'Sub-minute bars need 1s data (Jul 2024 onward)' : '';
  });
  movePill(el.querySelector('.sel'), el.querySelector('button.active'), first);
}

function renderPositions() {
  const p = broker.pos;
  const price = broker.last;
  let html = '<h4>Position</h4>';
  if (p) {
    const u = broker.unrealized();
    html += `<div class="row"><span><b class="${p.dir > 0 ? 'pos' : 'neg'}">${p.dir > 0 ? 'LONG' : 'SHORT'}</b> ${p.qty} @ ${p.avg.toFixed(2)}</span>
      <span class="${cls(u)}" id="pos-upnl">${money(u)}</span></div>
      <div class="row"><span class="muted">SL</span><input id="in-sl" type="number" step="0.25" value="${p.sl ?? ''}" placeholder="none" />
      <span class="muted">TP</span><input id="in-tp" type="number" step="0.25" value="${p.tp ?? ''}" placeholder="none" /></div>
      <div class="row"><span></span><button class="sm" id="btn-close">Close position</button></div>`;
  } else html += '<div class="muted">Flat</div>';
  html += '<h4>Pending orders</h4>';
  if (broker.orders.length) {
    for (const o of broker.orders) {
      html += `<div class="row"><span>${o.side.toUpperCase()} ${o.qty} ${o.type} @ ${o.price.toFixed(2)}</span><button class="sm" data-cancel="${o.id}">✕</button></div>`;
    }
  } else html += '<div class="muted">None</div>';
  html += `<h4>Market</h4><div class="row"><span class="muted">Last</span><span>${price != null ? price.toFixed(2) : '-'}</span></div>`;
  $('tab-pos').innerHTML = html;
  $('tab-pos').querySelectorAll('[data-cancel]').forEach((b) => {
    b.onclick = () => {
      broker.cancel(Number(b.dataset.cancel));
      afterTrade();
    };
  });
  if (p) {
    $('btn-close').onclick = () => {
      broker.flatten();
      afterTrade();
    };
    const setB = () => {
      const v = (id) => ($(id).value === '' ? null : roundTick(parseFloat($(id).value)));
      broker.setBracket(v('in-sl'), v('in-tp'));
      afterTrade();
    };
    $('in-sl').onchange = setB;
    $('in-tp').onchange = setB;
  }
}

const journalCtx = () => ({ api, toRows, toK, bucket, nowT: sim.nowT, tf: TF[tfKey], tz, min1s: meta.min_1s, fmtTime });
let lastShotSid = 0;
// Every entry goes straight into the journal: a snapshot of the chart is stored the moment a position opens.
function captureEntry() {
  const sid = broker.pos?.sid;
  if (sid == null || sid === lastShotSid) return;
  lastShotSid = sid;
  setTimeout(() => Journal.captureShot(chart, sid, { tf: TF[tfKey], tfKey, t: broker.pos?.entryT }), 150);
}

function journalCard(t, open) {
  const long = t.side === 'Long';
  const pnl = open ? broker.unrealized() : t.pnl;
  const levels = [t.sl != null ? `SL ${t.sl.toFixed(2)}` : '', t.tp != null ? `TP ${t.tp.toFixed(2)}` : ''].filter(Boolean).join('   ');
  return `<div class="jcard${open ? ' open' : ''}" data-sid="${t.sid ?? ''}" data-trade="${open ? 'open' : t.id}">
    <div class="jtop"><span class="jside ${long ? 'pos' : 'neg'}">${t.side}</span><span class="muted">${t.qty} ${broker.contract}${open ? '' : `, trade ${t.id}`}</span>
      ${open ? '<span class="jtag">Open</span>' : ''}<span class="jpnl ${cls(pnl)}">${money(pnl)}</span></div>
    <div class="jsub muted">${fmtTime(t.entryT)}</div>
    <div class="jprices"><span>${t.entry.toFixed(2)}${open ? '' : ` <i>to</i> ${t.exit.toFixed(2)}`}</span>${open ? '' : `<span class="${cls(t.points)}">${t.points > 0 ? '+' : ''}${t.points.toFixed(2)} pts</span>`}</div>
    ${levels ? `<div class="jsub muted">${levels}</div>` : ''}
    <div class="jshotbox"><img class="jshot none" alt="" /><div class="jnoshot">No chart captured for this entry</div></div>
    <input class="note" data-note="${open ? '' : t.id}" ${open ? 'disabled' : ''} placeholder="Add a note about this trade" value="${(t.note || '').replace(/"/g, '&quot;')}" />
    <div class="jbtns"><button data-review>Review chart</button></div>
  </div>`;
}

let journalFilter = 'all';
function renderJournal(root) {
  const p = broker.pos;
  const items = [];
  if (p) items.push({ open: true, t: { side: p.dir > 0 ? 'Long' : 'Short', qty: p.qty, entry: p.avg, entryT: p.entryT, sl: p.sl, tp: p.tp, sid: p.sid, note: '' } });
  const keep = {
    all: () => true,
    wins: (t) => t.pnl > 0,
    losses: (t) => t.pnl <= 0,
    notes: (t) => !!t.note,
  }[journalFilter];
  for (const t of [...broker.trades].reverse()) if (keep(t)) items.push({ open: false, t });
  const all = broker.trades;
  const counts = { all: all.length, wins: all.filter((t) => t.pnl > 0).length, losses: all.filter((t) => t.pnl <= 0).length, notes: all.filter((t) => t.note).length };
  const chip = (k, label) => `<button class="jchip${journalFilter === k ? ' on' : ''}" data-filter="${k}">${label} <span>${counts[k]}</span></button>`;
  const empty = all.length || p ? 'No trades match this filter.' : 'No entries yet. Every entry you take appears here with its chart.';
  root.innerHTML = `<div class="jfilters">${chip('all', 'All trades')}${chip('wins', 'Winners')}${chip('losses', 'Losers')}${chip('notes', 'With notes')}</div>
    <div class="jgrid">${items.length ? items.map((i) => journalCard(i.t, i.open)).join('') : `<div class="muted jempty">${empty}</div>`}</div>`;
  root.querySelectorAll('[data-filter]').forEach((b) => {
    b.onclick = () => {
      journalFilter = b.dataset.filter;
      renderJournal(root);
    };
  });
  root.querySelectorAll('.jcard').forEach((card, n) => {
    const { open, t } = items[n];
    const img = card.querySelector('.jshot');
    if (t.sid != null) {
      Journal.getShot(t.sid).then((shot) => {
        if (!shot) return;
        img.src = shot.img;
        img.classList.remove('none');
        card.querySelector('.jnoshot').remove();
        img.onclick = () => Journal.openLightbox(shot.img);
      });
    }
    card.querySelector('[data-review]').onclick = () => Journal.openReview(open ? { ...t, exit: null, exitT: null } : t, journalCtx());
  });
  root.querySelectorAll('[data-note]').forEach((i) => {
    i.onchange = () => {
      const t = broker.trades.find((x) => x.id === Number(i.dataset.note));
      if (t) t.note = i.value;
      save();
    };
  });
}

// ---------- session plan (dashboard option) ----------
const plan = createPlan({
  key: Sessions.scoped('nq-replay-plan-v1'),
  now: () => sim.nowT,
  tfSec: () => TF[tfKey],
  hasPos: () => !!broker.pos,
  tradeCount: () => broker.trades.length,
  cancelOrders: () => {
    const n = broker.orders.length;
    broker.orders.slice().forEach((o) => broker.cancel(o.id));
    if (n) toast(`Session ended: ${n} pending order${n === 1 ? '' : 's'} cancelled`);
  },
  jump: (ts, label) => startAt(ts, label),
  playing: () => playing,
  play: () => play(),
  toast: (m) => toast(m),
  fmt: (t) => new Date(t * 1000).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }),
});
function renderPlanChip() {
  const el = $('planchip');
  const txt = plan.text();
  el.classList.toggle('hidden', !txt);
  el.textContent = txt;
  el.classList.toggle('wait', txt.includes('waiting') || txt.includes('candle'));
}

let updateClock = () => {};
function updateUI() {
  updateClock();
  renderPlanChip();
  orderTools?.refresh();
  orderTools?.syncTicket();
  $('clock').textContent = `${fmtTime(sim.nowT)} (${tz === 'UTC' ? 'UTC' : tz.split('/')[1].replace('_', ' ')})`;
  const u = broker.unrealized();
  $('a-bal').textContent = money(broker.balance);
  $('a-real').textContent = money(broker.realized());
  $('a-real').className = cls(broker.realized());
  $('a-unreal').textContent = money(u);
  $('a-unreal').className = cls(u);
  const upnl = $('pos-upnl');
  if (upnl) {
    upnl.textContent = money(u);
    upnl.className = cls(u);
  }
  updateRules();
}

// ---------- prop-firm rules ----------
function gauge(label, text, frac, higherIsBetter = false) {
  const f = Math.max(0, Math.min(1, frac));
  const level = higherIsBetter ? '' : f >= 1 ? 'bad' : f >= 0.8 ? 'warn' : '';
  return `<div class="gauge"><div class="top"><span class="muted">${label}</span><b>${text}</b></div><div class="bar"><i class="${level}" style="width:${f * 100}%"></i></div></div>`;
}

function updateRules() {
  const r = broker.rules;
  const info = broker.rulesInfo();
  const chip = $('rules-chip');
  chip.textContent = info.status === 'off' ? '' : info.status === 'ok' ? 'ON' : info.status.toUpperCase();
  chip.className = info.status === 'off' ? '' : info.status;
  const banner = $('banner');
  if (info.status === 'breached' || info.status === 'passed') {
    banner.className = info.status;
    banner.textContent = `${info.status === 'breached' ? '⛔ ACCOUNT BREACHED' : '🎯 CHALLENGE PASSED'}: ${info.reason}. ${RACE ? 'You are out of the race.' : 'Press Reset to start again.'}`;
  } else banner.className = 'hidden';

  let html = '';
  if (info.status === 'off') html = '<div class="muted small">Rules are off.</div>';
  else {
    if (r.profitTarget) {
      html += gauge('Profit target', `${money(info.profit)} / ${money(r.profitTarget)}`, info.profit / r.profitTarget, true);
    }
    if (info.floor != null) {
      html += gauge('Drawdown floor', `${money(info.floor)} (${money(info.ddLeft)} left)`, 1 - info.ddLeft / r.trailingDD);
    }
    if (r.dailyLoss) {
      html += gauge('Daily loss', `${money(info.dailyUsed)} / ${money(r.dailyLoss)}`, info.dailyUsed / r.dailyLoss);
    }
    html += `<div class="row"><span class="muted">Equity</span><span>${money(info.equity)}</span></div>`;
  }
  $('rules-gauges').innerHTML = html;
}

function fillRulesForm() {
  const r = broker.rules;
  $('r-enabled').checked = r.enabled;
  $('r-size').value = r.accountSize;
  $('r-target').value = r.profitTarget;
  $('r-dd').value = r.trailingDD;
  $('r-daily').value = r.dailyLoss;
  $('r-trail').value = r.trailMode;
  $('r-lock').checked = r.lockAtStart;
}

function applyRules() {
  const num = (id) => Math.max(0, parseFloat($(id).value) || 0);
  const next = {
    enabled: $('r-enabled').checked,
    accountSize: Math.max(1000, num('r-size')),
    profitTarget: num('r-target'),
    trailingDD: num('r-dd'),
    dailyLoss: num('r-daily'),
    trailMode: $('r-trail').value,
    lockAtStart: $('r-lock').checked,
  };
  if (next.accountSize !== broker.rules.accountSize && !confirm('Changing the account size resets the account and trades. Continue?')) return;
  if (broker.setRules(next)) {
    lastShotSid = 0;
    Journal.clearShots();
  }
  // Rules enabled mid-session start from the current equity; a breach is only cleared by Reset.
  if (next.enabled && broker.rs.day === null && broker.rs.status === 'ok') {
    broker.rs.peak = Math.max(broker.startBalance, broker.equity());
  }
  afterTrade();
  toast(next.enabled ? 'Rules applied' : 'Rules turned off');
}

function afterTrade() {
  syncOverlays();
  updateUI();
  save();
  plan.check(); // a position closed by hand moves the session plan on right away, even while paused
}

let orderTools = null; // Sell/Buy box, right-click menu, ticket and order tags (ordertools.js)

// ---------- indicators ----------
const MAIN_IND = [SESSION_LEVELS, NEAREST_FVG, 'MA', 'EMA', 'SMA', 'BOLL', 'SAR', 'VWAP'];
const SUB_IND = ['VOL', 'MACD', 'RSI', 'KDJ', 'CCI', 'OBV'];
const subPanes = {};
function renderIndicators() {
  const menu = $('ind-menu');
  const group = (title, names, main) => {
    menu.insertAdjacentHTML('beforeend', `<h4>${title}</h4>`);
    for (const name of names) {
      const l = document.createElement('label');
      l.innerHTML = `<input type="checkbox" /> ${name}`;
      l.firstElementChild.onchange = (e) => {
        if (main) {
          if (e.target.checked) {
            chart.createIndicator(name === 'EMA' ? { name, calcParams: [9, 21] } : name, true, { id: 'candle_pane' });
          } else chart.removeIndicator('candle_pane', name);
        } else if (e.target.checked) subPanes[name] = chart.createIndicator(name, false);
        else chart.removeIndicator(subPanes[name], name);
      };
      menu.appendChild(l);
      // Session levels (on unless switched off) and the strategies (off unless switched on) survive reloads.
      const saved = { [SESSION_LEVELS]: 'nq-replay-levels', [NEAREST_FVG]: 'nq-replay-nearest-fvg' }[name];
      if (saved) {
        const box = l.firstElementChild;
        const show = box.onchange;
        const toggle = show;
        box.onchange = (e) => {
          toggle(e);
          try { localStorage.setItem(saved, box.checked ? '1' : '0'); } catch { /* ignore */ }
        };
        const onByDefault = name === SESSION_LEVELS;
        try { box.checked = onByDefault ? localStorage.getItem(saved) !== '0' : localStorage.getItem(saved) === '1'; } catch { box.checked = onByDefault; }
        if (box.checked) toggle({ target: box });
      }
    }
  };
  group('On chart', MAIN_IND, true);
  group('Separate pane', SUB_IND, false);
  $('btn-ind').onclick = (e) => {
    e.stopPropagation();
    menu.classList.toggle('hidden');
  };
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target)) menu.classList.add('hidden');
  });
}

// ---------- persistence ----------
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ t: sim.nowT, tfKey, tz, speed, broker: broker.serialize() }));
  } catch {
    /* storage unavailable */
  }
}
function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

// ---------- dashboard (home screen) ----------
let hasSavedSession = false;
function showDashboard() {
  pause();
  const el = $('dashboard');
  renderDashboard(el, broker, {
    tz,
    sessions: {
      list: Sessions.listSessions().map((x) => ({ ...x, ...Sessions.summary(x.id, BASE_KEY) })),
      active: Sessions.activeId(),
      onSelect: Sessions.selectSession,
      onNew: (name) => Sessions.createSession(name),
      onRename: (id, name) => {
        Sessions.renameSession(id, name);
        showDashboard();
      },
      onDelete: (id) => {
        if (Sessions.listSessions().length < 2) return toast('Cannot delete the only session');
        Sessions.deleteSession(id, [BASE_KEY, 'nq-replay-drawings-v1'], DB_BASE);
        showDashboard();
      },
    },
    startValue: new Date((sim.nowT || DEFAULT_START) * 1000).toISOString().slice(0, 16),
    renderJournal,
    hasProgress: hasSavedSession || broker.trades.length > 0 || !!broker.pos,
    marketSessions: MARKET_SESSIONS.map((m) => ({ id: m.id, name: m.name, h: m.h, m: m.m, dur: sessionLength(m) })),
    bufferCandles: BUFFER_CANDLES,
    planIds: plan.ids,
    randomStart: (hhmm) => {
      // Random weekday inside the loaded data, keeping the time of day from the input.
      const lo = meta.min_1m + 8 * 86400;
      const hi = meta.max_1m - 14 * 86400;
      for (let i = 0; i < 60; i++) {
        const d = new Date((lo + Math.random() * (hi - lo)) * 1000);
        const dow = d.getUTCDay();
        if (dow >= 1 && dow <= 5) return `${d.toISOString().slice(0, 10)}T${/^\d\d:\d\d$/.test(hhmm) ? hhmm : '14:30'}`;
      }
      return new Date(DEFAULT_START * 1000).toISOString().slice(0, 16);
    },
    contract: broker.contract,
    contractLocked: !!broker.pos || broker.orders.length > 0,
    onContract: (c) => {
      if (broker.pos || broker.orders.length || c === broker.contract) return;
      broker.contract = c;
      $('contract').value = c;
      save();
      showDashboard();
    },
    planOne: plan.oneTrade,
    onStartPlan: (ids, value, oneTrade) => {
      el.classList.add('hidden');
      hasSavedSession = true;
      const ts = value ? Date.parse(`${value}:00Z`) / 1000 : sim.nowT;
      const target = plan.begin(ids, ts, oneTrade);
      startAt(target, 'Starting session plan…').catch((e) => toast(String(e)));
      chart.resize();
    },
    onClearPlan: () => {
      plan.clear();
      showDashboard();
    },
    onStart: (value) => {
      el.classList.add('hidden');
      hasSavedSession = true;
      const ts = value ? Date.parse(`${value}:00Z`) / 1000 : 0;
      // Only jump when the date was changed; otherwise resume exactly where we were.
      // A session plan stays on either way (the "Stop" button on the dashboard turns it off).
      if (ts && Math.abs(ts - sim.nowT) >= 60) {
        startAt(plan.active ? plan.begin(plan.ids, ts, plan.oneTrade) : ts).catch((e) => toast(String(e)));
      }
      chart.resize();
    },
    onReset: () => {
      if (!confirm('Start a new session? This clears the account, trades and replay position.')) return;
      localStorage.removeItem(KEY);
      plan.clear();
      broker.reset();
      lastShotSid = 0;
      Journal.clearShots();
      hasSavedSession = false;
      startAt(DEFAULT_START).then(showDashboard);
    },
  });
  el.classList.remove('hidden');
}

// ---------- wiring ----------
function wire() {
  $('btn-play').innerHTML = ICON_PLAY;
  $('btn-dash').onclick = showDashboard;
  $('btn-play').onclick = () => (playing ? pause() : play());
  // Step moves forward by the unit picked in the speed dropdown (1s, 5s, 1m, ...), in base bars.
  const stepBars = () => Math.max(1, Math.round(speed / sim.resSec));
  const stepTitle = () => { const u = $('speed').selectedOptions[0]?.textContent ?? ''; return `Step forward ${u} (→)
Ctrl+Space or Shift+→: skip to the end of the current ${u}`; };
  $('btn-step').onclick = () => {
    pause();
    advance(stepBars(), false, speed);
  };
  const fixStepTitle = () => { $('btn-step').title = stepTitle(); };
  fixStepTitle();
  $('speed').addEventListener('change', fixStepTitle);
  $('btn-candle').onclick = () => {
    pause();
    advance(0, true);
  };
  const sp = $('speed');
  Object.entries(SPEEDS).forEach(([k, v]) => sp.add(new Option(k, v)));
  sp.value = speed;
  const ml = $('mult');
  try { mult = Number(localStorage.getItem('nq-replay-mult')) || 1; } catch { /* ignore */ }
  ml.value = mult;
  $('mult-l').textContent = `${mult}×`;
  ml.oninput = () => {
    mult = Number(ml.value);
    $('mult-l').textContent = `${mult}×`;
    try { localStorage.setItem('nq-replay-mult', String(mult)); } catch { /* ignore */ }
  };
  sp.onchange = () => {
    speed = Number(sp.value);
    acc = 0;
  };
  $('btn-flat').onclick = () => {
    broker.flatten();
    afterTrade();
  };
  $('contract').onchange = (e) => {
    if (broker.pos || broker.orders.length) {
      e.target.value = broker.contract;
      return toast('Flatten and cancel orders before switching contract');
    }
    broker.contract = e.target.value;
    save();
  };
  $('tz').onchange = (e) => {
    tz = e.target.value;
    chart.setTimezone(tz);
    updateUI();
    save();
  };
  $('btn-goto').onclick = () => {
    const v = $('goto').value;
    if (!v) return;
    startAt(Date.parse(`${v}:00Z`) / 1000).catch((e) => toast(String(e)));
  };
  const fillSessions = () => {
    const cur = $('sess').value;
    $('sess').innerHTML = MARKET_SESSIONS.map((s) => `<option value="${s.id}">${s.name} open</option>`).join('');
    if (MARKET_SESSIONS.some((s) => s.id === cur)) $('sess').value = cur;
  };
  fillSessions();
  $('sess-edit').onclick = () => openSessionEditor(fillSessions);
  const jumpSession = (dir) => {
    // in a race, jumping is forward only and only while flat, so no price is skipped with money on the line
    if (RACE && (dir < 0 || broker.pos || broker.orders.length || broker.locked)) return toast('Close your position and orders before jumping ahead');
    const t = sessionOpen($('sess').value, sim.nowT, dir);
    if (t == null) return toast('No session open found');
    $('goto').value = new Date(t * 1000).toISOString().slice(0, 16);
    startAt(t, `Jumping to ${$("sess").selectedOptions[0].textContent}…`).catch((e) => toast(String(e)));
  };
  $('sess').onchange = () => jumpSession(1);
  $('sess-next').onclick = () => jumpSession(1);
  $('sess-prev').onclick = () => jumpSession(-1);
  $('btn-reset').onclick = () => {
    if (!confirm('Reset account, trades and replay position?')) return;
    localStorage.removeItem(KEY);
    plan.clear();
    broker.reset();
    lastShotSid = 0;
    Journal.clearShots();
    startAt(DEFAULT_START);
  };
  // Phones: timeframe / session jump / go-to-date live behind one button.
  const moreBtn = $('topbar-more');
  const setMore = (open) => {
    $('topbar').classList.toggle('more-open', open);
    moreBtn.setAttribute('aria-expanded', open);
    chart.resize();
  };
  moreBtn.onclick = () => setMore(!$('topbar').classList.contains('more-open'));
  $('topbar').addEventListener('click', (e) => {
    if (e.target.closest('#tfs button, #sess-next, #sess-prev, #btn-goto')) setMore(false);
  });
  initTouchDraw(chart, $('chartwrap'));
  makeMovable($('replaybar'), 'nq-replay-pos-replaybar');
  makeMovable($('tradebox'), 'nq-replay-pos-tradebox');
  // Phones: the left drawing toolbar can be minimized to give the chart the full width.
  const toolsBtn = $('tools-toggle');
  const setTools = (open) => {
    $('app').classList.toggle('tools-hidden', !open);
    toolsBtn.setAttribute('aria-expanded', open);
    toolsBtn.setAttribute('aria-label', open ? 'Hide drawing tools' : 'Show drawing tools');
    toolsBtn.title = open ? 'Hide drawing tools' : 'Show drawing tools';
    try { localStorage.setItem('nq-replay-tools', open ? '1' : '0'); } catch { /* ignore */ }
    chart.resize();
  };
  toolsBtn.onclick = () => setTools($('app').classList.contains('tools-hidden'));
  try { if (localStorage.getItem('nq-replay-tools') === '0') $('app').classList.add('tools-hidden'); } catch { /* ignore */ }
  toolsBtn.setAttribute('aria-expanded', !$('app').classList.contains('tools-hidden'));
  const sideEl = $('side');
  const setPanel = (open) => {
    sideEl.classList.toggle('open', open);
    $('btn-panel').textContent = open ? 'Positions ▾' : 'Positions ▴';
    try { localStorage.setItem('nq-replay-panel', open ? '1' : '0'); } catch { /* ignore */ }
    chart.resize();
  };
  $('btn-panel').onclick = () => setPanel(!sideEl.classList.contains('open'));
  try { if (localStorage.getItem('nq-replay-panel') === '1') setPanel(true); } catch { /* ignore */ }
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      ['pos', 'rules'].forEach((n) => $(`tab-${n}`).classList.toggle('hidden', t.dataset.tab !== n));
    };
  });
  document.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (!$('dashboard').classList.contains('hidden')) return; // the dashboard is open over the chart
    if (e.code === 'Space' && e.ctrlKey) {
      e.preventDefault();
      pause();
      advance(0, true); // skip to the end of the current unit chosen in the speed dropdown
    } else if (e.code === 'Space') {
      e.preventDefault();
      playing ? pause() : play();
    } else if (e.code === 'ArrowRight') {
      pause();
      e.shiftKey ? advance(0, true) : advance(stepBars(), false, speed);
    }
  });
}

async function main() {
  meta = await api('/api/meta');
  Draw.init(chart, { getTz: () => tz, getPointValue: () => broker.spec.pointValue });
  initToolbar({ chart, toolsEl: $('tools'), wrapEl: $('chartwrap'), toast });
  initChartSettings({
    chart,
    chartEl: $('chart'),
    wrapEl: $('chartwrap'),
    getTz: () => tz,
    setTz: (v) => {
      $('tz').value = v;
      $('tz').onchange({ target: $('tz') });
    },
    getTitle: () => `NQ, ${tfKey}`,
    setTradeBox: (v) => { $('tradebox').style.display = v ? '' : 'none'; },
    setTradeLines: (v) => { if (showTradeLines !== v) { showTradeLines = v; syncOverlays(); } },
    openDrawingSettings: (id) => openDrawingDialog(id),
    openOrderTicket: (price, from) => orderTools?.openTicket(price, from),
  });
  updateClock = initChartBar({
    el: $('chartbar'),
    tzSelect: $('tz'),
    getTz: () => tz,
    getNow: () => sim.nowT,
    setTz: (v) => {
      $('tz').value = v;
      $('tz').onchange({ target: $('tz') });
    },
  });
  renderIndicators();
  wire();
  orderTools = initOrderTools({ chart, chartEl: $('chart'), wrapEl: $('chartwrap'), broker, toast, apply: afterTrade });
  const s = load();
  let t = DEFAULT_START;
  hasSavedSession = !!s;
  if (s) {
    tfKey = TF[s.tfKey] ? s.tfKey : tfKey;
    tz = s.tz || tz;
    speed = Object.values(SPEEDS).includes(s.speed) ? s.speed : speed;
    broker.restore(s.broker);
    lastShotSid = broker.pos?.sid ?? 0; // a restored position keeps its original shot
    t = s.t || t;
    chart.setTimezone(tz);
    $('tz').value = tz;
    $('speed').value = speed;
  }
  $('contract').value = broker.contract;
  fillRulesForm();
  $('r-apply').onclick = applyRules;
  $('goto').value = new Date(t * 1000).toISOString().slice(0, 16);
  renderTfs();
  sim.nowT = t;
  if (!RACE) {
    showDashboard(); // home screen first; data loads behind it
    window.__load?.done();
  } else {
    window.__load?.to(97); // a race starts on the chart, so wait for its prices
    t = setupRace.rules({ broker, plan, saved: s, t, fillRulesForm });
  }
  await startAt(t);
  window.__load?.done();
  Draw.restore();
  Draw.setTimeframe(TF[tfKey]);
  if (RACE) setupRace.begin({ broker, chart, pause, afterTrade, sim, toast });
}
main().catch((e) => {
  window.__load?.done();
  toast(String(e));
});
window.__nq = { chart, broker, sim, startAt, advance, Draw, openSettings };
// debugging handle
