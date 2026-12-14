// Trade journal helpers: an entry screenshot saved the moment a position opens (IndexedDB, so the
// localStorage session stays small), plus a modal that rebuilds the chart around a trade with its
// entry / exit / SL / TP drawn on it.
import { init, dispose } from 'klinecharts';
import { scoped } from './sessions.js';
import { dbSuffix } from './sync.js';

export const DB_BASE = 'nq-replay-shots';
const DB = scoped(DB_BASE) + dbSuffix();
const STORE = 'shots';
const SHOT_W = 760; // stored width in px

const open = () =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
async function tx(mode, fn) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
    });
  } catch {
    return undefined; // storage unavailable: the journal still works without images
  }
}
export const getShot = (sid) => tx('readonly', (s) => s.get(sid));
export const clearShots = () => tx('readwrite', (s) => s.clear());

// Snapshot the chart as it looks right now (candles, indicators and the entry / SL / TP lines).
export async function captureShot(chart, sid, meta) {
  if (await getShot(sid)) return;
  let url;
  try {
    url = chart.getConvertPictureUrl(true, 'jpeg', '#0d0d0d');
  } catch {
    return;
  }
  const img = new Image();
  await new Promise((r) => {
    img.onload = r;
    img.onerror = r;
    img.src = url;
  });
  if (!img.width) return;
  const scale = Math.min(1, SHOT_W / img.width);
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  await tx('readwrite', (s) => s.put({ img: c.toDataURL('image/jpeg', 0.72), ...meta }, sid));
}

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

export function openLightbox(src) {
  const box = el('div', 'jmodal');
  const img = el('img', 'jbig');
  img.src = src;
  box.append(img);
  box.onclick = () => box.remove();
  document.body.append(box);
}

const REVIEW_TFS = { '15s': 15, '30s': 30, '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400 };

// trade: { side, qty, entry, entryT, exit?, exitT?, sl?, tp?, sid }
// ctx: { api, toRows, toK, bucket, nowT, tf, tz, min1s, fmtTime }
export async function openReview(trade, ctx) {
  const meta = trade.sid != null ? await getShot(trade.sid) : null;
  let tf = meta?.tf ?? ctx.tf;
  const long = trade.side === 'Long';
  const closed = trade.exit != null;

  const modal = el('div', 'jmodal');
  const panel = el('div', 'jpanel');
  const title = `${trade.side} ${trade.qty} @ ${trade.entry.toFixed(2)}${closed ? ` → ${trade.exit.toFixed(2)}` : ' (open)'}`;
  const head = el('div', 'jhead', `<b>${title}</b><span class="muted">${ctx.fmtTime(trade.entryT)}</span>`);
  const close = el('button', 'jclose', '×');
  const bar = el('div', 'jbar');
  const chartEl = el('div', 'jchart');
  head.append(close);
  panel.append(head, bar, chartEl);
  modal.append(panel);
  document.body.append(modal);

  const chart = init(chartEl, {
    styles: {
      grid: { horizontal: { color: 'rgba(255,255,255,0.05)' }, vertical: { color: 'rgba(255,255,255,0.05)' } },
      candle: {
        bar: {
          upColor: '#26a69a', downColor: '#ef5350', noChangeColor: '#8a90a2',
          upBorderColor: '#26a69a', downBorderColor: '#ef5350', noChangeBorderColor: '#8a90a2',
          upWickColor: '#26a69a', downWickColor: '#ef5350', noChangeWickColor: '#8a90a2',
        },
      },
    },
  });
  chart.setPriceVolumePrecision(2, 0);
  chart.setTimezone(ctx.tz);
  chart.setOffsetRightDistance(260); // room for the entry / exit labels
  const shut = () => {
    gate = true;
    document.removeEventListener('keydown', onKey);
    dispose(chartEl);
    modal.remove();
  };
  const onKey = (e) => e.key === 'Escape' && shut();
  document.addEventListener('keydown', onKey);
  close.onclick = shut;
  modal.onclick = (e) => e.target === modal && shut();

  // Timeframe buttons, indicators and "fit to trade": the chart is fully pannable and zoomable too.
  const tfBtns = {};
  const btn = (label, onclick, cls = '') => {
    const b = el('button', `jb ${cls}`, label);
    b.onclick = onclick;
    bar.append(b);
    return b;
  };
  for (const [k, v] of Object.entries(REVIEW_TFS)) {
    if (v < 60 && trade.entryT < ctx.min1s) continue; // sub-minute bars only exist on the 1s data
    tfBtns[k] = btn(k, () => load(v), 'tf');
  }
  // ---- drawings: saved per journal entry and restored every time it is opened ----
  const DRAW_TOOLS = [
    ['Trend', 'segment'], ['Ray', 'rayLine'], ['H-line', 'horizontalStraightLine'], ['V-line', 'verticalStraightLine'],
    ['Channel', 'parallelStraightLine'], ['Rect', 'rect'], ['Fib', 'fibonacciLine'],
  ];
  const drawKey = `d:${trade.sid}`;
  const canDraw = trade.sid != null;
  const mine = new Map(); // overlay id -> { name, color, points }
  let drawColor = '#2962ff';
  let gate = true; // ignore overlay callbacks while restoring / closing
  let activeBtn = null;
  const styleFor = (name, c) => (name === 'rect' ? { rect: { color: `${c}22`, borderColor: c } } : { line: { color: c } });
  const persist = () => {
    if (!canDraw || gate) return;
    tx('readwrite', (st) => st.put([...mine.values()].map((r) => ({ ...r })), drawKey));
  };
  const pts = (o) => o.points.map((p) => ({ timestamp: p.timestamp, value: p.value }));
  function place(rec, drawing) {
    const id = chart.createOverlay({
      name: rec.name,
      lock: false,
      ...(drawing ? {} : { points: rec.points }),
      styles: styleFor(rec.name, rec.color),
      onDrawEnd: ({ overlay }) => {
        rec.points = pts(overlay);
        mine.set(overlay.id, rec);
        activeBtn?.classList.remove('on');
        activeBtn = null;
        persist();
        return false;
      },
      onPressedMoveEnd: ({ overlay }) => {
        rec.points = pts(overlay);
        persist();
        return false;
      },
      onRemoved: ({ overlay }) => {
        if (mine.delete(overlay.id)) persist();
        return false;
      },
      onRightClick: () => true, // klinecharts deletes the overlay on right-click unless this returns true
    });
    if (!drawing && id) mine.set(id, rec);
  }
  if (canDraw) {
    DRAW_TOOLS.forEach(([label, name]) => {
      const b = btn(label, () => {
        activeBtn?.classList.remove('on');
        activeBtn = b;
        b.classList.add('on');
        place({ name, color: drawColor, points: [] }, true);
      }, 'dr');
    });
    const col = el('input', 'jcolor');
    col.type = 'color';
    col.value = drawColor;
    col.title = 'Drawing color';
    col.oninput = () => (drawColor = col.value);
    bar.append(col);
    btn('Clear drawings', () => {
      const ids = [...mine.keys()];
      mine.clear();
      ids.forEach((id) => chart.removeOverlay(id));
      persist();
    });
  }
  bar.append(el('span', 'jsp'));
  const ind = (name, main) => {
    let on = false;
    const b = btn(name, () => {
      on = !on;
      b.classList.toggle('on', on);
      if (on) chart.createIndicator(name === 'EMA' ? { name, calcParams: [9, 21] } : name, main, main ? { id: 'candle_pane' } : undefined);
      else chart.removeIndicator(main ? 'candle_pane' : undefined, name);
    });
  };
  ind('EMA', true);
  ind('VWAP', true);
  ind('VOL', false);
  btn('Fit trade', () => fit());
  // Candles after the exit are shown up to the replay clock; this lifts that cap (it reveals bars the replay has not played yet).
  let spoil = false;
  const sp = btn('Show all after exit', () => {
    spoil = !spoil;
    sp.classList.toggle('on', spoil);
    load(tf);
  });

  // Put the exit near the right edge with some candles after it; pan right to see the rest.
  function fit() {
    const data = chart.getDataList();
    const at = ctx.bucket(trade.exitT ?? trade.entryT, tf) * 1000;
    const i = data.findIndex((k) => k.timestamp >= at);
    chart.scrollToDataIndex(Math.min(data.length - 1, (i < 0 ? data.length - 1 : i) + 30));
  }

  let marks = [];
  function draw() {
    marks.forEach((id) => chart.removeOverlay(id));
    marks = [];
    const last = chart.getDataList().at(-1);
    if (!last) return;
    const line = (price, color) =>
      price != null &&
      marks.push(chart.createOverlay({
        name: 'priceLine',
        lock: true,
        points: [{ timestamp: last.timestamp, value: price }],
        styles: { line: { color, style: 'dashed', size: 1, dashedValue: [6, 4] }, text: { color: '#fff', backgroundColor: color, borderColor: color } },
      }));
    line(trade.entry, '#f5a623');
    if (closed) line(trade.exit, '#8a90a2');
    line(trade.sl, '#ef5350');
    line(trade.tp, '#26a69a');
    const mark = (t, price, text, color, below) =>
      marks.push(chart.createOverlay({
        name: 'simpleAnnotation',
        lock: true,
        points: [{ timestamp: ctx.bucket(t, tf) * 1000, value: price }],
        extendData: text,
        styles: { line: { color }, text: { color: '#fff', backgroundColor: color, borderColor: color }, position: below ? 'bottom' : 'top' },
      }));
    mark(trade.entryT, trade.entry, `${long ? 'Buy' : 'Sell'} ${trade.entry.toFixed(2)}`, long ? '#2962ff' : '#f23645', long);
    if (closed) mark(trade.exitT, trade.exit, `Exit ${trade.exit.toFixed(2)}`, '#787b86', !long);
  }

  async function load(next) {
    tf = next;
    Object.entries(tfBtns).forEach(([k, b]) => b.classList.toggle('on', REVIEW_TFS[k] === tf));
    // Many candles after the exit/SL/TP, but by default never past the replay clock (no spoilers).
    const after = (trade.exitT ?? ctx.nowT) + tf * 150;
    const end = spoil ? after : Math.min(after, ctx.nowT + 1);
    try {
      const rows = await ctx.api(`/api/bars?tf=${tf}&end=${end}&limit=450`);
      chart.applyNewData(ctx.toRows(rows).map(ctx.toK));
    } catch (e) {
      chartEl.textContent = String(e);
      return;
    }
    draw();
    fit();
    if (canDraw && gate) {
      const saved = (await getShot(drawKey)) || [];
      saved.forEach((r) => place(r, false));
      gate = false;
    }
  }
  await load(tf);
}
