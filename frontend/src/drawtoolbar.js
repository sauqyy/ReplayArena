import * as D from './drawings.js';
import { ICONS } from './icons.js';
import { POS_STATS } from './drawings.js';

const PANE = 'candle_pane';
const FAV_KEY = 'nq-replay-fav-tools-v1';
const TPL_KEY = 'nq-replay-drawing-templates-v1';
const RECENT_KEY = 'nq-replay-emoji-recent-v1';
const DEFAULT_FAVS = ['trend', 'ray', 'hline', 'hray', 'vline', 'fib', 'long', 'short', 'text', 'highlighter', 'arrow', 'rect', 'path', 'circle'];
const SHORTCUTS = { trend: 'Alt + T', hline: 'Alt + H', hray: 'Alt + J', vline: 'Alt + V', crossline: 'Alt + C', fib: 'Alt + F', rect: 'Alt + Shift + R' };

const GROUPS = [
  { id: 'cursor', items: [{ items: ['c_cross', 'c_dot', 'c_arrow'] }] },
  { id: 'lines', items: [{ t: 'LINES', items: ['trend', 'ray', 'info', 'extended', 'hline', 'hray', 'vline', 'crossline'] }, { t: 'CHANNELS', items: ['channel'] }] },
  { id: 'fib', tip: 'Gann and Fibonacci tools', items: [{ items: ['fib'] }] },
  { id: 'patterns', tip: 'Patterns', items: [{ t: 'CHART PATTERNS', items: ['xabcd', 'hs', 'abcd'] }] },
  { id: 'forecast', tip: 'Forecasting and measurement tools', items: [{ t: 'FORECASTING', items: ['long', 'short'] }, { t: 'MEASURERS', items: ['prange', 'drange', 'measure'] }] },
  { id: 'shapes', tip: 'Geometric shapes', items: [
    { t: 'BRUSHES', items: ['brush', 'highlighter'] },
    { t: 'ARROWS', items: ['arrowmarker', 'arrow', 'arrowup', 'arrowdown'] },
    { t: 'SHAPES', items: ['rect', 'rrect', 'path', 'circle', 'ellipse', 'polyline', 'triangle', 'arc', 'curve', 'dcurve'] }] },
  { id: 'text', tip: 'Annotation tools', items: [{ t: 'TEXT AND NOTES', items: ['text', 'note', 'label'] }] },
  { id: 'emoji', tip: 'Icons', emoji: true },
];
const CURSORS = {
  c_cross: { label: 'Cross', icon: 'cross' },
  c_dot: { label: 'Dot', icon: 'dot' },
  c_arrow: { label: 'Arrow', icon: 'arrowcursor' },
};
const label = (k) => CURSORS[k]?.label || D.DEFS[k]?.label || k;
const icon = (k) => ICONS[CURSORS[k]?.icon || k] || ICONS.cross;
const drawable = (k) => k in D.DEFS;

let chart;
let root;
let wrap;
let toast = () => {};
let favs;
let recent;
const lastPick = {};
let cursorKey = 'c_cross';
let capture = null;
let popupEl = null;

// ---------- tiny dom helpers ----------
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach((c) => c != null && el.append(c));
  return el;
};
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

function closePopup() {
  popupEl?.remove();
  popupEl = null;
}
function popup(anchor, node, { side = 'below', cls = '' } = {}) {
  closePopup();
  const el = h('div', { class: `tvpop ${cls}` }, node);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const hh = el.offsetHeight;
  let x = side === 'right' ? r.right + 2 : r.left;
  let y = side === 'right' ? r.top : r.bottom + 4;
  x = Math.max(4, Math.min(x, innerWidth - w - 4));
  y = Math.max(4, Math.min(y, innerHeight - hh - 4));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  popupEl = el;
  return el;
}
document.addEventListener('pointerdown', (e) => {
  if (popupEl && !popupEl.contains(e.target) && !e.target.closest('[data-keeppop]')) closePopup();
}, true);

// ---------- favourites ----------
const isFav = (k) => favs.includes(k);
function toggleFav(k) {
  favs = isFav(k) ? favs.filter((x) => x !== k) : [...favs, k];
  jset(FAV_KEY, favs);
  renderFavBar();
}

// ---------- activation ----------
function setCursor(k) {
  cursorKey = k;
  const show = k !== 'c_arrow';
  const dotOnly = k === 'c_dot';
  chart.setStyles({
    crosshair: {
      show,
      horizontal: { line: { show: !dotOnly } },
      vertical: { line: { show: !dotOnly } },
    },
  });
}
function endCapture() {
  capture?.remove();
  capture = null;
}
function pick(k, extra) {
  closePopup();
  endCapture();
  if (CURSORS[k]) {
    D.cancelTool();
    setCursor(k);
    refreshActive();
    return;
  }
  const grp = GROUPS.find((g) => g.items?.some((s) => s.items.includes(k)));
  if (grp) lastPick[grp.id] = k;
  const def = D.DEFS[k];
  if (def?.free) {
    D.cancelTool();
    startCapture(k);
  } else D.startTool(k, extra);
  refreshActive();
  renderGroups();
}

// ---------- freehand + zoom capture layer ----------
function startCapture(mode) {
  endCapture();
  const b = chart.getSize(PANE, 'main');
  const layer = h('div', { class: 'tvcapture' });
  layer.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`;
  const cv = h('canvas', { width: b.width, height: b.height });
  layer.append(cv);
  wrap.append(layer);
  capture = layer;
  capture.mode = mode;
  const ctx = cv.getContext('2d');
  let pts = [];
  let a = null;
  const local = (e) => {
    const r = layer.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  layer.addEventListener('pointerdown', (e) => {
    layer.setPointerCapture(e.pointerId);
    a = local(e);
    pts = [a];
  });
  layer.addEventListener('pointermove', (e) => {
    if (!a) return;
    const p = local(e);
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (mode === 'zoom') {
      ctx.fillStyle = 'rgba(41,98,255,.18)';
      ctx.strokeStyle = '#2962ff';
      ctx.fillRect(a.x, a.y, p.x - a.x, p.y - a.y);
      ctx.strokeRect(a.x, a.y, p.x - a.x, p.y - a.y);
    } else {
      pts.push(p);
      const hl = mode === 'highlighter';
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = hl ? 'rgba(255,235,59,.4)' : '#2962ff';
      ctx.lineWidth = hl ? 12 : 2;
      ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.stroke();
    }
  });
  layer.addEventListener('pointerup', (e) => {
    if (!a) return;
    const p = local(e);
    const off = { x: b.left, y: b.top };
    if (mode === 'zoom') {
      zoomTo(a, p, off);
      endCapture();
      D.cancelTool();
      refreshActive();
    } else {
      const abs = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1).map((q) => ({ x: q.x + off.x, y: q.y + off.y }));
      endCapture();
      D.addBrush(mode, abs);
      refreshActive();
    }
    a = null;
  });
}
function zoomTo(a, p, off) {
  const [x0, x1] = [a.x, p.x].sort((m, n) => m - n);
  if (x1 - x0 < 12) return;
  const P = chart.convertFromPixel([{ x: x0 + off.x, y: a.y + off.y }, { x: x1 + off.x, y: p.y + off.y }], { paneId: PANE, absolute: true });
  D.zoomY(P[0].value, P[1].value);
  const bars = Math.max(3, P[1].dataIndex - P[0].dataIndex + 1);
  const width = chart.getSize(PANE, 'main').width;
  chart.setBarSpace(width / bars);
  chart.scrollToDataIndex(P[0].dataIndex);
}

// ---------- left toolbar ----------
function refreshActive() {
  const active = D.getActive() || (capture ? capture.mode : null);
  root.querySelectorAll('[data-group]').forEach((b) => {
    const g = GROUPS.find((x) => x.id === b.dataset.group);
    let on = false;
    if (g.id === 'cursor') on = !active;
    else if (g.items) on = g.items.some((s) => s.items.includes(active));
    else if (g.emoji) on = active === 'emoji';
    b.classList.toggle('on', on);
  });
  root.querySelector('[data-act="measure"]')?.classList.toggle('on', ['measure', 'prange', 'drange'].includes(active) && false);
  root.querySelector('[data-act="zoom"]')?.classList.toggle('on', capture?.mode === 'zoom');
  root.querySelector('[data-act="keep"]')?.classList.toggle('on', D.getKeep());
  root.querySelector('[data-act="lock"]')?.classList.toggle('on', D.isLockedAll());
  root.querySelector('[data-act="hide"]')?.classList.toggle('on', D.isHidden());
  root.querySelector('[data-act="magnet"]')?.classList.toggle('on', D.getMagnet() !== 'normal');
}

function flyout(g, anchor) {
  if (g.emoji) return emojiPicker(anchor);
  const box = h('div', { class: 'tvmenu' });
  g.items.forEach((sec, si) => {
    if (si) box.append(h('div', { class: 'tvsep' }));
    if (sec.t) box.append(h('div', { class: 'tvsec' }, sec.t));
    sec.items.forEach((k) => {
      const row = h('div', { class: `tvrow${(D.getActive() === k || (g.id === 'cursor' && cursorKey === k && !D.getActive())) ? ' sel' : ''}`, onclick: () => pick(k) },
        h('span', { class: 'ic', html: icon(k) }),
        h('span', { class: 'lb' }, label(k)),
        SHORTCUTS[k] ? h('span', { class: 'sc' }, SHORTCUTS[k]) : null,
        drawable(k) ? h('button', {
          class: `star${isFav(k) ? ' on' : ''}`, title: 'Add to favorites',
          html: isFav(k) ? ICONS.starfill : ICONS.star,
          onclick: (e) => { e.stopPropagation(); toggleFav(k); row.querySelector('.star').classList.toggle('on', isFav(k)); row.querySelector('.star').innerHTML = isFav(k) ? ICONS.starfill : ICONS.star; },
        }) : null);
      box.append(row);
    });
  });
  popup(anchor, box, { side: 'right', cls: 'tvflyout' });
}

const EMOJI = {
  '😀': ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '😉', '😊', '😍', '😎', '🤩', '🤔', '😐', '😴', '😭', '😡', '😱', '🥳', '🤯', '👍', '👎', '👏', '🙏', '💪', '👀', '🧠', '🤝'],
  '🐂': ['🐂', '🐻', '🦅', '🦈', '🐋', '🐺', '🦁', '🐍', '🐢', '🦄', '🔥', '🌊', '⚡', '🌪️', '❄️', '🌈', '☀️', '🌙', '⭐', '🌟', '🍀', '🌲', '🌵', '🌹', '🍄', '🐝', '🦋', '🐎', '🐳', '🦍'],
  '🚀': ['🚀', '✈️', '🚗', '🏁', '🎯', '💣', '🧨', '⚔️', '🛡️', '🔔', '📈', '📉', '📊', '💰', '💵', '💎', '🏆', '🥇', '📌', '📍', '🔑', '🔒', '💡', '🧲', '⏰', '📅', '🔍', '⚙️', '🧭', '📣'],
  '❤️': ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '✅', '❌', '⚠️', '⛔', '❓', '❗', '➕', '➖', '✔️', '➡️', '⬆️', '⬇️', '⬅️', '↗️', '↘️', '🔺', '🔻', '🟢', '🔴', '🟡', '🔵', '⚪'],
};
function emojiPicker(anchor) {
  const box = h('div', { class: 'tvemoji' });
  const body = h('div', { class: 'ebody' });
  const tabs = h('div', { class: 'etabs' });
  const place = (e) => {
    recent = [e, ...recent.filter((x) => x !== e)].slice(0, 12);
    jset(RECENT_KEY, recent);
    pick('emoji', { text: e });
  };
  const grid = (list) => h('div', { class: 'egrid' }, list.map((e) => h('button', { onclick: () => place(e) }, e)));
  const show = (cat) => {
    body.replaceChildren(
      h('div', { class: 'esec' }, 'RECENTLY USED'),
      recent.length ? grid(recent) : h('div', { class: 'eempty' }, 'Nothing yet'),
      h('div', { class: 'esec' }, 'ALL'),
      grid(EMOJI[cat]),
    );
    [...tabs.children].forEach((t) => t.classList.toggle('on', t.dataset.c === cat));
  };
  Object.keys(EMOJI).forEach((c) => tabs.append(h('button', { 'data-c': c, onclick: () => show(c) }, c)));
  box.append(tabs, body, h('div', { class: 'efoot' }, h('span', { class: 'on' }, 'Emojis')));
  popup(anchor, box, { side: 'right', cls: 'tvflyout' });
  show('😀');
}

function magnetMenu(anchor) {
  const row = (m, text) => h('div', { class: `tvrow${D.getMagnet() === m ? ' sel' : ''}`, onclick: () => { D.setMagnet(D.getMagnet() === m ? 'normal' : m); closePopup(); refreshActive(); } },
    h('span', { class: 'ic', html: ICONS.magnet }), h('span', { class: 'lb' }, text));
  popup(anchor, h('div', { class: 'tvmenu' }, row('weak_magnet', 'Weak magnet'), row('strong_magnet', 'Strong magnet')), { side: 'right', cls: 'tvflyout' });
}

function renderGroups() {
  GROUPS.forEach((g) => {
    const b = root.querySelector(`[data-group="${g.id}"]`);
    if (!b) return;
    const k = g.id === 'cursor' ? cursorKey : g.emoji ? 'emoji' : lastPick[g.id] || g.items[0].items[0];
    b.querySelector('.gi').innerHTML = icon(k);
    b.title = g.id === 'cursor' ? label(cursorKey) : g.tip || label(k);
  });
}

function buildLeft() {
  root.replaceChildren();
  const sep = () => root.append(h('div', { class: 'tvsepbar' }));
  const group = (g) => {
    const b = h('div', { class: 'tvbtn', 'data-group': g.id },
      h('span', { class: 'gi' }),
      h('span', { class: 'chev', html: ICONS.chevron, onclick: (e) => { e.stopPropagation(); flyout(g, b); }, 'data-keeppop': true }));
    b.addEventListener('click', () => {
      if (g.id === 'cursor') return pick(cursorKey);
      if (g.emoji) return emojiPicker(b);
      pick(lastPick[g.id] || g.items[0].items[0]);
    });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); flyout(g, b); });
    b.addEventListener('dblclick', () => {});
    root.append(b);
  };
  const act = (name, ic, tip, fn, flyoutFn) => {
    const b = h('div', { class: 'tvbtn', 'data-act': name, title: tip, 'data-keeppop': !!flyoutFn },
      h('span', { class: 'gi', html: ICONS[ic] }),
      flyoutFn ? h('span', { class: 'chev', html: ICONS.chevron, 'data-keeppop': true, onclick: (e) => { e.stopPropagation(); flyoutFn(b); } }) : null);
    b.addEventListener('click', () => fn(b));
    b.dataset.ic = ic;
    root.append(b);
    return b;
  };
  GROUPS.slice(0, 5).forEach(group);
  group(GROUPS[5]);
  group(GROUPS[6]);
  group(GROUPS[7]);
  sep();
  act('measure', 'measure', 'Measure', () => pick('measure'));
  act('zoom', 'zoom', 'Zoom in', () => { D.cancelTool(); startCapture('zoom'); refreshActive(); });
  sep();
  act('magnet', 'magnet', 'Magnet mode', () => { D.setMagnet(D.getMagnet() === 'normal' ? 'weak_magnet' : 'normal'); refreshActive(); }, magnetMenu);
  act('keep', 'keep', 'Stay in drawing mode', () => { D.setKeep(!D.getKeep()); refreshActive(); });
  const lockBtn = act('lock', 'unlock', 'Lock all drawings', () => {
    D.setLockedAll(!D.isLockedAll());
    lockBtn.querySelector('.gi').innerHTML = ICONS[D.isLockedAll() ? 'lock' : 'unlock'];
    lockBtn.title = D.isLockedAll() ? 'Unlock all drawings' : 'Lock all drawings';
    refreshActive();
  });
  const hideBtn = act('hide', 'eye', 'Hide all drawings', () => {
    D.setHidden(!D.isHidden());
    hideBtn.querySelector('.gi').innerHTML = ICONS[D.isHidden() ? 'eyeoff' : 'eye'];
    hideBtn.title = D.isHidden() ? 'Show all drawings' : 'Hide all drawings';
    refreshActive();
  });
  sep();
  act('trash', 'trash', 'Remove drawings', () => { D.removeAll(); toast('All drawings removed'); });
  renderGroups();
  refreshActive();
}

// ---------- favourites bar ----------
let favBar;
function renderFavBar() {
  if (!favBar) return;
  favBar.replaceChildren(h('span', { class: 'grip', html: ICONS.grip }));
  favs.filter(drawable).forEach((k) => favBar.append(h('button', { class: `fb${D.getActive() === k ? ' on' : ''}`, title: label(k), html: icon(k), onclick: () => pick(k) })));
  favBar.classList.toggle('hidden', favs.length === 0);
  makeDraggable(favBar, favBar.querySelector('.grip'));
}
function makeDraggable(el, grip) {
  if (!grip) return;
  grip.onpointerdown = (e) => {
    const wr = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    el.style.transform = 'none';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    const mv = (ev) => {
      el.style.left = `${Math.max(0, Math.min(ev.clientX - dx - wr.left, wr.width - r.width))}px`;
      el.style.top = `${Math.max(0, Math.min(ev.clientY - dy - wr.top, wr.height - r.height))}px`;
    };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    e.preventDefault();
  };
}

// ---------- color picker ----------
const mix = (hex, to, t) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (to - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};
const GRAYS = ['#ffffff', '#dbdbdb', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#1e222d', '#000000'];
const HUES = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
const CUSTOM_KEY = 'nq-replay-custom-colors';
const clamp01 = (v) => Math.min(1, Math.max(0, v));
function hsvToHex(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${[f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}
function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  const mx = Math.max(r, g, b);
  const d = mx - Math.min(r, g, b);
  let hue = 0;
  if (d) hue = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: hue * 60, s: mx ? d / mx : 0, v: mx };
}
const validHex = (x) => /^#[0-9a-f]{6}$/i.test(x);
function colorPicker(anchor, value, onChange, opacity) {
  const box = h('div', { class: 'tvcolor' });
  const swatch = (c) => h('button', { class: `sw${c.toLowerCase() === String(value).toLowerCase() ? ' on' : ''}`, style: `background:${c}`, onclick: (e) => { value = c; onChange({ color: c }); box.querySelectorAll('.sw').forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); } });
  const row = (cols) => h('div', { class: 'swrow' }, cols.map(swatch));
  box.append(row(GRAYS));
  [0.8, 0.6, 0.4, 0.2, 0].forEach((t) => box.append(row(HUES.map((c) => (t ? mix(c, 255, t) : c)))));
  box.append(row(HUES.map((c) => mix(c, 0, 0.35))));
  const saved = jget(CUSTOM_KEY, []);
  const savedRow = h('div', { class: 'swrow saved' }, saved.map(swatch));
  const panel = h('div', { class: 'cpick' });
  panel.hidden = true;
  const plus = h('button', { class: 'plus', onclick: () => { panel.hidden = !panel.hidden; if (!panel.hidden) build(); } }, '+');
  box.append(h('div', { class: 'swcustom' }, savedRow, plus), panel);

  function build() {
    panel.replaceChildren();
    let hsv = hexToHsv(validHex(value) ? value : '#2962ff');
    const preview = h('span', { class: 'cp-prev' });
    const hex = h('input', { class: 'tvin cp-hex', spellcheck: false });
    const add = h('button', { class: 'tvbtn2 cp-add' }, 'Add');
    const area = h('div', { class: 'cp-area' }, h('i', { class: 'cp-thumb' }));
    const hue = h('div', { class: 'cp-hue' }, h('i', { class: 'cp-mark' }));
    const paint = (fromInput) => {
      const col = hsvToHex(hsv.h, hsv.s, hsv.v);
      value = col;
      preview.style.background = col;
      if (!fromInput) hex.value = col;
      area.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvToHex(hsv.h, 1, 1)})`;
      area.firstChild.style.left = `${hsv.s * 100}%`;
      area.firstChild.style.top = `${(1 - hsv.v) * 100}%`;
      hue.firstChild.style.top = `${(hsv.h / 360) * 100}%`;
      onChange({ color: col });
    };
    const drag = (el, fn) => {
      el.onpointerdown = (e) => {
        el.setPointerCapture(e.pointerId);
        const go = (ev) => { const r = el.getBoundingClientRect(); fn(clamp01((ev.clientX - r.left) / r.width), clamp01((ev.clientY - r.top) / r.height)); paint(false); };
        go(e);
        el.onpointermove = go;
        el.onpointerup = () => { el.onpointermove = null; el.onpointerup = null; };
      };
    };
    drag(area, (x, y) => { hsv.s = x; hsv.v = 1 - y; });
    drag(hue, (x, y) => { hsv.h = Math.min(359.9, y * 360); });
    hex.oninput = () => { const t = hex.value.startsWith('#') ? hex.value : `#${hex.value}`; if (validHex(t)) { hsv = hexToHsv(t); paint(true); } };
    add.onclick = () => {
      const col = hsvToHex(hsv.h, hsv.s, hsv.v);
      const list = [col, ...jget(CUSTOM_KEY, []).filter((x) => x !== col)].slice(0, 10);
      jset(CUSTOM_KEY, list);
      savedRow.replaceChildren(...list.map(swatch));
      panel.hidden = true;
    };
    panel.append(h('div', { class: 'cp-top' }, preview, hex, add), h('div', { class: 'cp-body' }, area, hue));
    paint(false);
  }
  if (opacity != null) {
    const val = h('span', {}, `${Math.round(opacity * 100)}%`);
    const sl = h('input', { type: 'range', min: 0, max: 100, value: Math.round(opacity * 100) });
    sl.oninput = () => { val.textContent = `${sl.value}%`; onChange({ opacity: sl.value / 100 }); };
    box.append(h('div', { class: 'oprow' }, h('span', {}, 'Opacity'), sl, val));
  }
  popup(anchor, box, { cls: 'tvcolorpop' });
}
const swatchBtn = (color, onClick, opacity) => {
  const b = h('button', { class: 'tvswatch', 'data-keeppop': true, style: `--c:${opacity != null ? colorWithOp(color, opacity) : color}` });
  b.onclick = () => onClick(b);
  return b;
};
const colorWithOp = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

// ---------- templates ----------
const TPL_FIELDS = ['fib', 'co', 'tco', 'lco', 'color', 'width', 'dash', 'fill', 'fillOn', 'fillOp', 'extL', 'extR', 'mid', 'tc', 'ts', 'bold', 'italic', 'tv', 'th'];
function templateMenu(anchor, id) {
  const o = D.get(id);
  const key = D.edOfId(id).key || o.name;
  const store = jget(TPL_KEY, {});
  const list = store[key] || {};
  const pickFields = (ed) => Object.fromEntries(TPL_FIELDS.map((f) => [f, ed[f]]));
  const box = h('div', { class: 'tvmenu small' },
    h('div', { class: 'tvrow', onclick: () => { const n = prompt('Template name'); if (!n) return; list[n] = pickFields(D.edOfId(id)); store[key] = list; jset(TPL_KEY, store); closePopup(); toast(`Template "${n}" saved`); } }, h('span', { class: 'lb' }, 'Save drawing template as…')),
    h('div', { class: 'tvrow', onclick: () => { D.saveDefault(key, pickFields(D.edOfId(id))); closePopup(); toast('Saved as default for new drawings'); } }, h('span', { class: 'lb' }, 'Save as default')),
    h('div', { class: 'tvrow', onclick: () => { D.patch(id, D.defaultFor(key, true)); closePopup(); } }, h('span', { class: 'lb' }, 'Apply default')),
    Object.keys(list).length ? h('div', { class: 'tvsep' }) : null,
    Object.keys(list).map((n) => h('div', { class: 'tvrow', onclick: () => { D.patch(id, list[n]); closePopup(); } }, h('span', { class: 'lb' }, n))));
  popup(anchor, box, { cls: 'tvflyout' });
}

// ---------- floating selection bar ----------
let floatBar;
const WIDTHS = [1, 2, 3, 4];
function renderFloat() {
  const id = D.getSelected();
  floatBar.classList.toggle('hidden', !id);
  if (!id) return;
  const ed = D.edOfId(id);
  const key = ed.key;
  const caps = D.DEFS[key]?.caps || [];
  const bar = floatBar;
  bar.replaceChildren(h('span', { class: 'grip', html: ICONS.grip }));
  const btn = (ic, title, fn, extra = '') => {
    const b = h('button', { class: `fb ${extra}`, title, 'data-keeppop': true, html: ic });
    b.onclick = () => fn(b);
    bar.append(b);
    return b;
  };
  const underline = (b, color) => { b.append(h('i', { class: 'ul', style: `background:${color}` })); };
  btn(ICONS.template, 'Templates', (b) => templateMenu(b, id));
  if (caps.includes('pos')) {
    underline(btn(ICONS.pen, 'Lines color', (a) => colorPicker(a, ed.lc, (v) => D.patch(id, v.color ? { lc: v.color } : { lco: v.opacity }), ed.lco ?? 1)), ed.lc);
    underline(btn(ICONS.bucket, 'Stop color', (a) => colorPicker(a, ed.sc, (v) => D.patch(id, v.color ? { sc: v.color } : { sop: v.opacity }), ed.sop)), ed.sc);
    underline(btn(ICONS.bucket, 'Target color', (a) => colorPicker(a, ed.gc, (v) => D.patch(id, v.color ? { gc: v.color } : { gop: v.opacity }), ed.gop)), ed.gc);
    underline(btn('<span class="tbig">T</span>', 'Text color', (a) => colorPicker(a, ed.tc, (v) => D.patch(id, v.color ? { tc: v.color } : { tco: v.opacity }), ed.tco ?? 1)), ed.tc);
  }
  if (caps.includes('line')) {
    const b = btn(ICONS.pen, 'Line color', (a) => colorPicker(a, ed.color, (v) => D.patch(id, v.color ? { color: v.color } : { co: v.opacity }), ed.co ?? 1));
    underline(b, ed.color);
  }
  if (caps.includes('fill')) {
    const b = btn(ICONS.bucket, 'Fill color', (a) => colorPicker(a, ed.fill, (v) => D.patch(id, v.color ? { fill: v.color, fillOn: true } : { fillOp: v.opacity }), ed.fillOp));
    underline(b, ed.fill);
  }
  if (caps.includes('text')) {
    const b = btn('<span class="tbig">T</span>', 'Text color', (a) => colorPicker(a, ed.tc, (v) => D.patch(id, v.color ? { tc: v.color } : { tco: v.opacity }), ed.tco ?? 1));
    underline(b, ed.tc);
  }
  if (caps.includes('line')) {
    btn(`<span class="wl"><i style="height:${Math.min(ed.width, 4)}px"></i></span><span class="wt">${ed.width}px</span>`, 'Line width', (a) => {
      popup(a, h('div', { class: 'tvmenu small' }, WIDTHS.map((w) => h('div', { class: `tvrow${w === ed.width ? ' sel' : ''}`, onclick: () => { D.patch(id, { width: w }); closePopup(); } },
        h('span', { class: 'wl big' }, h('i', { style: `height:${w}px` })), h('span', { class: 'lb' }, `${w}px`)))), { cls: 'tvflyout' });
    }, 'wide');
    btn(`<span class="dl ${ed.dash}"></span>`, 'Line style', (a) => {
      popup(a, h('div', { class: 'tvmenu small' }, ['solid', 'dashed', 'dotted'].map((d) => h('div', { class: `tvrow${d === ed.dash ? ' sel' : ''}`, onclick: () => { D.patch(id, { dash: d }); closePopup(); } },
        h('span', { class: `dl ${d}` }), h('span', { class: 'lb' }, d[0].toUpperCase() + d.slice(1))))), { cls: 'tvflyout' });
    });
  }
  btn(ICONS.settings, 'Settings', () => openDialog(id));
  btn(ICONS[ed.locked ? 'lock' : 'unlock'], ed.locked ? 'Unlock' : 'Lock', () => { D.patch(id, { locked: !ed.locked }); });
  btn(ICONS.trash, 'Remove', () => D.remove(id));
  btn(ICONS.more, 'More', (a) => {
    popup(a, h('div', { class: 'tvmenu small' },
      h('div', { class: 'tvrow', onclick: () => { D.clone(id); closePopup(); } }, h('span', { class: 'ic', html: ICONS.clone }), h('span', { class: 'lb' }, 'Clone')),
      h('div', { class: 'tvrow', onclick: () => { D.order(id, true); closePopup(); } }, h('span', { class: 'ic', html: ICONS.front }), h('span', { class: 'lb' }, 'Bring to front')),
      h('div', { class: 'tvrow', onclick: () => { D.order(id, false); closePopup(); } }, h('span', { class: 'ic', html: ICONS.back }), h('span', { class: 'lb' }, 'Send to back'))), { cls: 'tvflyout' });
  });
  makeDraggable(bar, bar.querySelector('.grip'));
}

// ---------- settings dialog ----------
let dialogEl = null;
const pad = (n) => String(n).padStart(2, '0');
function tzParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return p;
}
const toLocalStr = (ms, tz) => { const p = tzParts(ms, tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
function fromLocalStr(s, tz) {
  const asUtc = Date.parse(`${s}:00Z`);
  const p = tzParts(asUtc, tz);
  const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return asUtc - (shown - asUtc);
}

export function openDrawingDialog(id, tab) { openDialog(id, tab); }
function openDialog(id, tab) {
  dialogEl?.remove();
  const o = D.get(id);
  if (!o) return;
  const key = D.edOfId(id).key;
  const def = D.DEFS[key] || {};
  const caps = def.caps || [];
  const snap = { points: o.points.map((p) => ({ timestamp: p.timestamp, value: p.value })), ed: JSON.parse(JSON.stringify(o.extendData)) };
  const hasStyle = caps.some((c) => ['line', 'fill', 'extend', 'mid'].includes(c));
  const hasText = caps.includes('text');
  const isPos = !!def.pos;
  const tabs = isPos ? ['Inputs', 'Style', 'Visibility'] : [hasStyle && 'Style', hasText && 'Text', def.free ? null : 'Coordinates', 'Visibility'].filter(Boolean);
  let cur = tab && tabs.includes(tab) ? tab : tabs[0];
  const body = h('div', { class: 'dbody' });
  const tabBar = h('div', { class: 'dtabs' });
  const E = () => D.edOfId(id);
  const set = (p) => { D.patch(id, p, { quiet: true }); };
  const title = h('span', {}, E().title || def.label || key);

  const row = (lab, ...kids) => h('div', { class: 'drow' }, h('span', { class: 'dl' }, lab), h('div', { class: 'dc' }, ...kids));
  const select = (opts, val, fn, w) => {
    const s = h('select', { class: 'tvsel', style: w ? `width:${w}px` : '' }, opts.map(([v, t]) => h('option', { value: v }, t)));
    s.value = val;
    s.onchange = () => fn(s.value);
    return s;
  };
  const opBtn = (ck, ok) => swatchBtn(E()[ck], (b) => colorPicker(b, E()[ck], (c) => {
    set(c.color ? { [ck]: c.color } : { [ok]: c.opacity });
    b.style.setProperty('--c', colorWithOp(E()[ck], E()[ok] ?? 1));
  }, E()[ok] ?? 1), E()[ok] ?? 1);
  const chk = (val, fn) => { const c = h('input', { type: 'checkbox', class: 'tvchk' }); c.checked = val; c.onchange = () => fn(c.checked); return c; };

  const renderFib = () => {
    const ed = E();
    const f = ed.fib || D.FIB_DEFAULT;
    const update = (mut) => { const nf = JSON.parse(JSON.stringify(E().fib || D.FIB_DEFAULT)); mut(nf); set({ fib: nf }); return nf; };
    const ext = ed.extL && ed.extR ? 'both' : ed.extL ? 'left' : ed.extR ? 'right' : 'none';
    const dashes = [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']];
    const pick = (get, apply) => {
      const cur = get();
      return swatchBtn(cur.c, (b) => colorPicker(b, get().c, (v) => {
        apply(v);
        b.style.setProperty('--c', colorWithOp(get().c, get().o ?? 1));
      }, cur.o ?? 1), cur.o ?? 1);
    };
    body.append(
      row('Trendline',
        chk(f.tl, (v) => update((n) => { n.tl = v; })),
        pick(() => ({ c: (E().fib || f).tlc, o: (E().fib || f).tlo }), (v) => update((n) => { if (v.color) n.tlc = v.color; else n.tlo = v.opacity; })),
        select(dashes, f.tldash, (x) => update((n) => { n.tldash = x; }), 90)),
      row('Levels line',
        select(dashes, ed.dash, (x) => set({ dash: x }), 110),
        select([[1, '1px'], [2, '2px'], [3, '3px'], [4, '4px']], ed.width, (x) => set({ width: Number(x) }), 80)),
      row('Extend', select([['none', "Don't extend"], ['left', 'Left'], ['right', 'Right'], ['both', 'Both']], ext, (x) => set({ extL: x === 'left' || x === 'both', extR: x === 'right' || x === 'both' }), 180)));
    const grid = h('div', { class: 'fibgrid' });
    const cell = (i) => {
      const lv = () => (E().fib || D.FIB_DEFAULT).levels[i];
      const num = h('input', { type: 'number', step: '0.001', class: 'tvin' });
      num.value = lv().r;
      num.disabled = !lv().on;
      num.onchange = () => { const v = parseFloat(num.value); if (Number.isFinite(v)) update((n) => { n.levels[i].r = v; }); else num.value = lv().r; };
      const on = chk(lv().on, (v) => { num.disabled = !v; update((n) => { n.levels[i].on = v; }); });
      const sw = pick(lv, (v) => update((n) => { if (v.color) n.levels[i].c = v.color; else n.levels[i].o = v.opacity; }));
      return h('div', { class: 'fibcell' }, on, num, sw);
    };
    for (let i = 0; i < 12; i++) grid.append(cell(i), cell(i + 12));
    body.append(grid);
    const one = swatchBtn('#787b86', (b) => colorPicker(b, f.levels[0].c, (v) => update((n) => n.levels.forEach((l) => { if (v.color) l.c = v.color; else l.o = v.opacity; })).levels && renderTab(), 1));
    one.classList.add('two');
    const bgOp = h('input', { type: 'range', min: 0, max: 100, class: 'fibop', value: Math.round(f.bgOp * 100) });
    bgOp.oninput = () => update((n) => { n.bgOp = bgOp.value / 100; });
    body.append(
      h('div', { class: 'drow fibone' }, h('span', { class: 'dl' }, 'Use one color'), one),
      h('div', { class: 'drow' }, h('label', { class: 'chkrow' }, chk(f.bg, (v) => update((n) => { n.bg = v; })), 'Background'), bgOp),
      h('div', { class: 'drow' }, h('label', { class: 'chkrow' }, chk(f.rev, (v) => update((n) => { n.rev = v; })), 'Reverse')));
  };
  const renderStyle = () => {
    if (key === 'fib') return renderFib();
    const ed = E();
    const boxy = caps.includes('fill');
    if (caps.includes('extend')) {
      const v = ed.extL && ed.extR ? 'both' : ed.extL ? 'left' : ed.extR ? 'right' : 'none';
      body.append(row('Extend', select([['none', "Don't extend"], ['left', 'Left'], ['right', 'Right'], ['both', 'Both']], v, (x) => set({ extL: x === 'left' || x === 'both', extR: x === 'right' || x === 'both' }), 180)));
    }
    if (caps.includes('line')) {
      body.append(row(boxy ? 'Border' : 'Line',
        opBtn('color', 'co'),
        select([[1, '1px'], [2, '2px'], [3, '3px'], [4, '4px']], ed.width, (x) => set({ width: Number(x) }), 70),
        select([['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], ed.dash, (x) => set({ dash: x }), 90)));
    }
    if (caps.includes('mid')) body.append(row('Middle line', chk(ed.mid, (v) => set({ mid: v }))));
    if (caps.includes('fill')) {
      body.append(row('Background',
        chk(ed.fillOn, (v) => set({ fillOn: v })),
        swatchBtn(ed.fill, (b) => colorPicker(b, ed.fill, (c) => {
          const e = E();
          set(c.color ? { fill: c.color, fillOn: true } : { fillOp: c.opacity });
          b.style.setProperty('--c', colorWithOp(c.color || e.fill, c.opacity ?? e.fillOp));
        }, ed.fillOp), ed.fillOp)));
    }
  };
  const renderText = () => {
    const ed = E();
    const size = select([10, 11, 12, 14, 16, 20, 24, 30, 40].map((n) => [n, String(n)]), ed.ts, (x) => set({ ts: Number(x) }), 80);
    const bold = h('button', { class: `tvtog${ed.bold ? ' on' : ''}`, onclick: () => { set({ bold: !E().bold }); bold.classList.toggle('on'); } }, h('b', {}, 'B'));
    const ital = h('button', { class: `tvtog${ed.italic ? ' on' : ''}`, onclick: () => { set({ italic: !E().italic }); ital.classList.toggle('on'); } }, h('i', {}, 'I'));
    const ta = h('textarea', { class: 'tvta', placeholder: 'Add text' });
    ta.value = ed.kind === 'label' ? '' : ed.text || '';
    if (ed.kind === 'label') ta.disabled = true;
    ta.oninput = () => set({ text: ta.value });
    body.append(
      h('div', { class: 'dfmt' }, opBtn('tc', 'tco'), size, bold, ital),
      ta);
    if (ed.kind === 'text' || ed.kind === 'note' || ed.kind === 'label' || ed.kind === 'emoji') return;
    body.append(h('div', { class: 'drow al' }, h('span', { class: 'dl' }, 'Text alignment'),
      select([['inside', 'Inside'], ['top', 'Top'], ['bottom', 'Bottom']], ed.tv, (x) => set({ tv: x }), 100),
      select([['left', 'Left'], ['center', 'Center'], ['right', 'Right']], ed.th, (x) => set({ th: x }), 100)));
    setTimeout(() => ta.focus(), 0);
  };
  const renderCoords = () => {
    const pts = D.get(id).points;
    const tz = D.tz();
    pts.forEach((p, i) => {
      const price = h('input', { type: 'number', step: '0.25', class: 'tvin', value: p.value == null ? '' : Number(p.value).toFixed(2) });
      const time = h('input', { type: 'datetime-local', class: 'tvin wide', value: p.timestamp ? toLocalStr(p.timestamp, tz) : '' });
      const apply = () => {
        const cur = D.get(id).points.map((q) => ({ timestamp: q.timestamp, value: q.value }));
        if (price.value !== '') cur[i].value = parseFloat(price.value);
        if (time.value) cur[i].timestamp = fromLocalStr(time.value, tz);
        D.setPoints(id, cur);
      };
      price.onchange = apply;
      time.onchange = apply;
      body.append(h('div', { class: 'drow' }, h('span', { class: 'dl' }, `Point ${i + 1}`), h('div', { class: 'dc' }, h('label', { class: 'mini' }, 'Price', price), h('label', { class: 'mini' }, `Time (${tz === 'UTC' ? 'UTC' : tz.split('/')[1].replace('_', ' ')})`, time))));
    });
  };
  const renderVis = () => {
    const ed = E();
    [['s', 'Seconds'], ['m', 'Minutes'], ['h', 'Hours'], ['d', 'Days']].forEach(([k, t]) => body.append(row(t, chk(ed.vis[k] !== false, (v) => set({ vis: { [k]: v } })))));
  };
  const renderPosStyle = () => {
    const ed = E();
    const dashSel = select([['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']], ed.ldash, (x) => set({ ldash: x }), 90);
    const colorRow = (lab, ck, ok) => row(lab, swatchBtn(ed[ck], (b) => colorPicker(b, ed[ck], (c) => {
      set(c.color ? { [ck]: c.color } : { [ok]: c.opacity });
      b.style.setProperty('--c', colorWithOp(c.color || E()[ck], c.opacity ?? E()[ok]));
    }, ed[ok]), ed[ok]));
    const check = (lab, key) => h('div', { class: 'drow' }, h('label', { class: 'chkrow' }, chk(ed[key], (v) => set({ [key]: v })), lab));
    const statsBtn = h('button', { class: 'tvsel statsbtn', 'data-keeppop': true });
    const statsText = () => (E().stats.length ? E().stats.map((k) => POS_STATS.find((x) => x[0] === k)[1]).join(', ') : 'None');
    statsBtn.textContent = statsText();
    statsBtn.onclick = () => {
      popup(statsBtn, h('div', { class: 'tvmenu small' }, POS_STATS.map(([k, t]) => {
        const c = chk(E().stats.includes(k), (v) => {
          const cur = E().stats.filter((x) => x !== k);
          set({ stats: v ? POS_STATS.map((x) => x[0]).filter((x) => x === k || cur.includes(x)) : cur });
          statsBtn.textContent = statsText();
        });
        return h('label', { class: 'tvrow' }, c, h('span', { class: 'lb' }, t));
      })), { cls: 'tvflyout' });
    };
    body.append(
      row('Lines', opBtn('lc', 'lco'), dashSel),
      colorRow('Stop color', 'sc', 'sop'),
      colorRow('Target color', 'gc', 'gop'),
      row('Text', opBtn('tc', 'tco'),
        select([10, 11, 12, 14, 16, 20, 24].map((n) => [n, String(n)]), ed.ts, (x) => set({ ts: Number(x) }), 80)),
      check('Price labels', 'plabels'),
      h('div', { class: 'dsec' }, 'INFO'),
      row('Stats', statsBtn),
      check('Compact stats mode', 'compact'),
      check('Always show stats', 'always'));
  };
  const renderPosInputs = () => {
    const pv = D.pointValue();
    const TK = 0.25;
    const st = () => {
      const pts = D.get(id).points;
      const entry = pts[0].value;
      return { entry, tp: pts[2].value - entry, sl: pts[3].value - entry, ed: E() };
    };
    const setPos = (entry, tp, sl) => {
      const pts = D.get(id).points.map((q) => ({ timestamp: q.timestamp, value: q.value }));
      pts[0].value = entry;
      pts[1].value = entry;
      pts[2].value = entry + tp;
      pts[3].value = entry + sl;
      D.setPoints(id, pts);
    };
    const riskUsd = () => { const s = st(); return Math.abs(s.sl) * pv * (s.ed.qty || 1); };
    const fields = [];
    const num = (get, apply, step = 'any', w) => {
      const el = h('input', { type: 'number', step, class: 'tvin', style: w ? `width:${w}px` : '' });
      el.onchange = () => { const v = parseFloat(el.value); if (!Number.isNaN(v)) apply(v); sync(); };
      fields.push([el, get]);
      return el;
    };
    const sync = () => fields.forEach(([el, get]) => { if (document.activeElement !== el) el.value = get(); });
    const riskInput = num(
      () => { const s = st(); return Number((s.ed.riskUnit === '%' ? (riskUsd() / s.ed.acct) * 100 : riskUsd()).toFixed(2)); },
      (v) => {
        const s = st();
        const usd = s.ed.riskUnit === '%' ? (v / 100) * s.ed.acct : v;
        set({ qty: Math.max(1, Math.round(usd / ((Math.abs(s.sl) || TK) * pv))) });
      }, '0.01', 90);
    const unit = select([['%', '%'], ['USD', 'USD']], E().riskUnit, (x) => { set({ riskUnit: x }); sync(); }, 80);
    body.append(
      row('Account size', num(() => st().ed.acct, (v) => set({ acct: Math.max(1, v) }), 'any', 90)),
      row('Lot size', num(() => st().ed.qty, (v) => set({ qty: Math.max(1, Math.round(v)) }), '1', 90)),
      row('Risk', riskInput, unit),
      row('Entry price', num(() => st().entry.toFixed(2), (v) => { const s = st(); setPos(v, s.tp, s.sl); }, TK, 110)),
      h('div', { class: 'dsec' }, 'PROFIT LEVEL'),
      row('Ticks', num(() => Math.round(Math.abs(st().tp) / TK), (v) => { const s = st(); setPos(s.entry, Math.sign(s.tp || 1) * Math.max(1, v) * TK, s.sl); }, '1', 110)),
      row('Price', num(() => (st().entry + st().tp).toFixed(2), (v) => { const s = st(); setPos(s.entry, v - s.entry, s.sl); }, TK, 110)),
      h('div', { class: 'dsec' }, 'STOP LEVEL'),
      row('Ticks', num(() => Math.round(Math.abs(st().sl) / TK), (v) => { const s = st(); setPos(s.entry, s.tp, Math.sign(s.sl || -1) * Math.max(1, v) * TK); }, '1', 110)),
      row('Price', num(() => (st().entry + st().sl).toFixed(2), (v) => { const s = st(); setPos(s.entry, s.tp, v - s.entry); }, TK, 110)));
    sync();
  };
  const renderTab = () => {
    body.replaceChildren();
    tabBar.replaceChildren(...tabs.map((t) => h('button', { class: `dtab${t === cur ? ' on' : ''}`, onclick: () => { cur = t; renderTab(); } }, t)));
    ({ Inputs: renderPosInputs, Style: isPos ? renderPosStyle : renderStyle, Text: renderText, Coordinates: renderCoords, Visibility: renderVis })[cur]();
  };

  const finish = (ok) => {
    if (!ok) D.restoreState(id, snap);
    else D.patch(id, {});
    dialogEl.remove();
    dialogEl = null;
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') finish(true);
  };
  document.addEventListener('keydown', onKey, true);
  const tplBtn = h('button', { class: 'tvbtn2 ghost', 'data-keeppop': true, onclick: () => templateMenu(tplBtn, id) }, 'Template ', h('span', { html: ICONS.chevdown }));
  dialogEl = h('div', { class: 'tvmodal', onpointerdown: (e) => { if (e.target === dialogEl) finish(false); } },
    h('div', { class: key === 'fib' ? 'tvdialog fib' : 'tvdialog' },
      h('div', { class: 'dhead' }, title, h('button', { class: 'pen', title: 'Rename', html: ICONS.edit, onclick: () => { const n = prompt('Drawing name', E().title || def.label); if (n != null) { set({ title: n }); title.textContent = n || def.label; } } }),
        h('button', { class: 'x', html: ICONS.close, onclick: () => finish(false) })),
      tabBar, body,
      h('div', { class: 'dfoot' }, tplBtn, h('span', { class: 'sp' }), h('button', { class: 'tvbtn2', onclick: () => finish(false) }, 'Cancel'), h('button', { class: 'tvbtn2 primary', onclick: () => finish(true) }, 'Ok'))));
  document.body.append(dialogEl);
  renderTab();
}

// ---------- shortcuts ----------
function keys(e) {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || dialogEl) return;
  if (e.key === 'Escape') {
    closePopup();
    endCapture();
    D.cancelTool();
    D.select(null);
    refreshActive();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && D.getSelected()) {
    e.preventDefault();
    D.remove(D.getSelected());
    return;
  }
  if (!e.altKey) return;
  const map = { KeyT: 'trend', KeyH: 'hline', KeyJ: 'hray', KeyV: 'vline', KeyC: 'crossline', KeyF: 'fib' };
  const k = e.shiftKey && e.code === 'KeyR' ? 'rect' : !e.shiftKey && map[e.code];
  if (k) { e.preventDefault(); pick(k); }
}

// ---------- init ----------
export function initToolbar({ chart: c, toolsEl, wrapEl, toast: t }) {
  chart = c;
  root = toolsEl;
  wrap = wrapEl;
  toast = t;
  favs = jget(FAV_KEY, DEFAULT_FAVS);
  recent = jget(RECENT_KEY, []);
  favBar = h('div', { class: 'tvfloat tvfav' });
  floatBar = h('div', { class: 'tvfloat tvsel hidden' });
  wrap.append(favBar, floatBar);
  buildLeft();
  renderFavBar();
  D.on((type, data) => {
    if (type === 'tool') { refreshActive(); renderFavBar(); }
    if (type === 'select' || type === 'change' || type === 'moved') renderFloat();
    if (type === 'drawend' && data.openText) openDialog(data.id, 'Text');
  });
  document.addEventListener('keydown', keys);
  chart.getDom().addEventListener('dblclick', () => { const id = D.getSelected(); if (id) openDialog(id); });
}

export { h, popup, closePopup, colorPicker, swatchBtn };
