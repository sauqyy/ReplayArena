// Market-session opens (New York wall time) used by the "jump to session" control.
// dur = session length in minutes (used by the session plan to know when a session ends).
const DEFAULTS = [
  { id: 'asia', name: 'Asia', h: 20, m: 0, dur: 240 },
  { id: 'london', name: 'London', h: 2, m: 0, dur: 180 },
  { id: 'ny', name: 'New York AM', h: 9, m: 30, dur: 90 },
  { id: 'nypm', name: 'NY PM', h: 13, m: 30, dur: 150 },
];
const durOf = (s) => (Number.isFinite(s.dur) && s.dur >= 15 ? s.dur : DEFAULTS.find((d) => d.id === s.id)?.dur ?? 360);
const STORE_KEY = 'nq-replay-market-sessions-v1';

function load() {
  if (window.__race) return DEFAULTS.map((s) => ({ ...s })); // the same session times for every player
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY));
    if (Array.isArray(v) && v.length && v.every((s) => s.id && s.name && s.h >= 0 && s.h < 24 && s.m >= 0 && s.m < 60)) return v.map((s) => ({ ...s, dur: durOf(s) }));
  } catch { /* fall through to defaults */ }
  return DEFAULTS.map((s) => ({ ...s }));
}

export let MARKET_SESSIONS = load();

export function saveSessions(list) {
  MARKET_SESSIONS = list;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

// Dialog to edit the session names and open times (New York time); calls onSave(list) when applied.
export function openSessionEditor(onSave) {
  const wrap = document.createElement('div');
  wrap.className = 'sess-editor';
  wrap.innerHTML = `<div class="sess-box"><h3>Trading sessions <small>(New York time: name, open, length in minutes)</small></h3>
    <div class="sess-rows"></div>
    <div class="sess-actions"><button data-a="add">+ Add</button><button data-a="reset">Reset defaults</button><span class="spacer"></span>
    <button data-a="cancel">Cancel</button><button data-a="save" class="buy">Save</button></div></div>`;
  const rows = wrap.querySelector('.sess-rows');
  const addRow = (s) => {
    const r = document.createElement('div');
    r.className = 'sess-row';
    r.dataset.id = s.id;
    const t = `${String(s.h).padStart(2, '0')}:${String(s.m).padStart(2, '0')}`;
    r.innerHTML = `<input class="n" type="text" maxlength="20" /><input class="t" type="time" value="${t}" /><input class="d" type="number" min="15" max="1440" step="15" value="${durOf(s)}" title="Length in minutes" /><button title="Remove">✕</button>`;
    r.querySelector('.n').value = s.name;
    r.querySelector('button').onclick = () => r.remove();
    rows.appendChild(r);
  };
  MARKET_SESSIONS.forEach(addRow);
  wrap.onclick = (e) => {
    const a = e.target.dataset?.a;
    if (e.target === wrap || a === 'cancel') return wrap.remove();
    if (a === 'add') addRow({ id: `s${Date.now().toString(36)}`, name: 'Custom', h: 9, m: 0, dur: 180 });
    else if (a === 'reset') { rows.innerHTML = ''; DEFAULTS.forEach(addRow); }
    else if (a === 'save') {
      const list = [...rows.children].map((r) => {
        const [h, m] = (r.querySelector('.t').value || '').split(':').map(Number);
        return { id: r.dataset.id, name: r.querySelector('.n').value.trim(), h, m, dur: Math.max(15, Number(r.querySelector('.d').value) || 360) };
      }).filter((s) => s.name && Number.isFinite(s.h) && Number.isFinite(s.m));
      if (!list.length) return;
      saveSessions(list);
      onSave(list);
      wrap.remove();
    }
  };
  document.body.appendChild(wrap);
}

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', weekday: 'short',
});
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function nyParts(ts) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, dow: DOW[p.weekday], h: +p.hour, mi: +p.minute };
}

// Unix seconds of a New York wall-clock time.
function nyWall(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi) / 1000;
  const p = nyParts(guess);
  return guess + (guess - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) / 1000);
}

// Futures trade Sun 18:00 – Fri 17:00 NY, so evening opens fall Sun–Thu and the rest Mon–Fri.
const isTradingOpen = (dow, h) => (h >= 18 ? dow <= 4 : dow >= 1 && dow <= 5);

// Opens of one session within a week either side of `ts`, ascending.
function opens(def, ts) {
  const out = [];
  const base = nyParts(ts);
  for (let i = -8; i <= 8; i++) {
    const day = new Date(Date.UTC(base.y, base.mo - 1, base.d + i, 12));
    const t = nyWall(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), def.h, def.m);
    if (isTradingOpen(nyParts(t).dow, def.h)) out.push(t);
  }
  return out;
}

// Next (dir = 1) or previous (dir = -1) open of the session relative to `ts`.
export function sessionOpen(id, ts, dir = 1) {
  const def = MARKET_SESSIONS.find((s) => s.id === id);
  if (!def) return null;
  const list = opens(def, ts);
  return dir > 0 ? list.find((t) => t > ts + 1) ?? null : [...list].reverse().find((t) => t < ts - 1) ?? null;
}

// Session windows {start, end} (unix seconds) within a week either side of `ts`, ascending by start.
export function sessionWindows(id, ts) {
  const def = MARKET_SESSIONS.find((s) => s.id === id);
  if (!def) return [];
  return opens(def, ts).map((t) => ({ start: t, end: t + durOf(def) * 60, id, name: def.name }));
}
export const sessionLength = durOf;

// Futures trading day (rolls at 18:00 New York): a number like 20250108.
export function tradingDay(ts) {
  const p = nyParts(ts + 6 * 3600);
  return p.y * 10000 + p.mo * 100 + p.d;
}
