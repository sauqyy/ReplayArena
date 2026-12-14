// Multiple backtest sessions. Each session has its own account, trades, replay position, drawings and
// journal screenshots. The first session ("default") keeps the original storage keys, so existing data
// carries over. Switching sessions reloads the page, so every module simply reads the active keys.
import { dbSuffix } from './sync.js';

const LIST_KEY = 'nq-replay-sessions-v1';
const ACTIVE_KEY = 'nq-replay-active-v1';
const DEFAULT_ID = 'default';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

let list = read(LIST_KEY, []);
if (!list.some((s) => s.id === DEFAULT_ID)) list.unshift({ id: DEFAULT_ID, name: 'Session 1' });
let active = read(ACTIVE_KEY, DEFAULT_ID);
if (!list.some((s) => s.id === active)) active = DEFAULT_ID;
write(LIST_KEY, list);

export const activeId = () => active;
export const listSessions = () => list.map((s) => ({ ...s }));

// Storage name for the active session (or another one).
// A race keeps its account, trades, drawings and screenshots apart from your own backtest sessions.
const race = window.__race;
export const scoped = (base, id = active) => {
  if (race) return `nqx-race:${race.code}:${race.round}:${race.me}:${base}`;
  return id === DEFAULT_ID ? base : `${base}:${id}`;
};

function switchTo(id) {
  write(ACTIVE_KEY, id);
  location.reload();
}

export const selectSession = (id) => { if (id !== active) switchTo(id); };

export function createSession(name) {
  const id = Date.now().toString(36);
  list.push({ id, name: name || `Session ${list.length + 1}` });
  write(LIST_KEY, list);
  switchTo(id);
}

export function renameSession(id, name) {
  const s = list.find((x) => x.id === id);
  if (!s || !name) return;
  s.name = name;
  write(LIST_KEY, list);
}

// Removes a session's data; `extraKeys` are the localStorage bases owned by other modules.
export function deleteSession(id, extraKeys, dbBase) {
  if (list.length < 2) return false;
  for (const k of extraKeys) { try { localStorage.removeItem(scoped(k, id)); } catch { /* ignore */ } }
  try { indexedDB.deleteDatabase(scoped(dbBase, id) + dbSuffix()); } catch { /* ignore */ }
  list = list.filter((s) => s.id !== id);
  write(LIST_KEY, list);
  if (id === active) switchTo(list[0].id);
  return true;
}

// Headline numbers for a session card, read straight from its saved state.
export function summary(id, baseKey) {
  const d = read(scoped(baseKey, id), null);
  const b = d?.broker;
  if (!b) return { trades: 0, net: 0, balance: null, t: null };
  const trades = b.trades || [];
  return { trades: trades.length, net: trades.reduce((s, t) => s + t.pnl, 0), balance: b.balance, t: d.t ?? null };
}
