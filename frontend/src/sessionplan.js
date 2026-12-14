// Session plan: trade only the chosen sessions (1 or 2). When a session ends the replay jumps to the next
// chosen one. If a position is still open at the end, wait for it to close, then give BUFFER candles
// (of the chart timeframe) before jumping. Every jump leaves the replay paused.
import { sessionWindows, MARKET_SESSIONS, tradingDay } from './marketsessions.js';

export const BUFFER_CANDLES = 5;

// With `oneTrade`, the first trade of a trading day sends the replay straight to the next trading day.
// env: { key, now(), tfSec(), hasPos(), tradeCount(), cancelOrders(), jump(ts, label), playing(), play(), toast(msg), fmt(ts) }
export function createPlan(env) {
  let st = null; // { ids, endT, waiting, bufferEnd }
  let busy = false;
  try {
    const v = JSON.parse(localStorage.getItem(env.key));
    if (v && Array.isArray(v.ids) && v.ids.length) st = v;
  } catch { /* no saved plan */ }

  const persist = () => {
    try {
      if (st) localStorage.setItem(env.key, JSON.stringify(st));
      else localStorage.removeItem(env.key);
    } catch { /* storage unavailable */ }
  };

  // Earliest window of the chosen sessions that has not finished at `ts`.
  const nextWindow = (ids, ts) =>
    ids
      .flatMap((id) => sessionWindows(id, ts))
      .filter((w) => w.end > ts)
      .sort((a, b) => a.start - b.start || a.end - b.end)[0] ?? null;

  // Earliest window of the chosen sessions that starts on a later trading day than `ts`.
  const nextDayWindow = (ids, ts) => {
    const day = tradingDay(ts);
    return ids
      .flatMap((id) => sessionWindows(id, ts))
      .filter((w) => tradingDay(w.start) > day)
      .sort((a, b) => a.start - b.start)[0] ?? null;
  };

  const names = () => (st ? st.ids.map((id) => MARKET_SESSIONS.find((s) => s.id === id)?.name ?? id).join(' + ') : '');

  async function goTo(pick) {
    busy = true;
    const was = env.playing();
    try {
      const now = env.now();
      const w = pick(st.ids, now);
      if (!w) return;
      if (w.start > now) {
        env.cancelOrders();
        await env.jump(w.start, `Next session: ${w.name}…`);
        // Always stay paused on the new session so you can look at it before the replay runs.
        env.toast(`Session plan: ${w.name} open${was ? ', paused. Press play to continue' : ''}`);
      }
      st.endT = w.end;
      st.waiting = false;
      st.bufferEnd = 0;
      st.day = tradingDay(Math.max(now, w.start));
      st.baseCount = env.tradeCount();
      persist();
    } finally {
      busy = false;
    }
  }
  const advanceWindow = () => goTo(nextWindow);

  return {
    get active() { return !!st; },
    get ids() { return st ? [...st.ids] : []; },
    // Turn the plan on; returns the timestamp the replay should start at.
    get oneTrade() { return !!st?.oneTrade; },
    begin(ids, ts, oneTrade = false) {
      const w = nextWindow(ids, ts);
      st = { ids, endT: w ? w.end : 0, waiting: false, bufferEnd: 0, oneTrade, day: tradingDay(w && w.start > ts ? w.start : ts), baseCount: env.tradeCount() };
      persist();
      return w && w.start > ts ? w.start : ts;
    },
    clear() {
      st = null;
      persist();
    },
    // Called after every batch of revealed bars.
    async check() {
      if (!st || busy) return;
      const t = env.now();
      if (st.oneTrade) {
        const d = tradingDay(t);
        if (d !== st.day) { st.day = d; st.baseCount = env.tradeCount(); persist(); }
        // First trade of the day is closed: skip the rest of the day.
        if (!env.hasPos() && env.tradeCount() > st.baseCount) return goTo(nextDayWindow);
      }
      if (t < st.endT) return;
      if (env.hasPos()) {
        if (!st.waiting) { st.waiting = true; st.bufferEnd = 0; persist(); }
        return;
      }
      if (st.waiting) { // the trade just closed: start the buffer
        st.waiting = false;
        st.bufferEnd = t + BUFFER_CANDLES * env.tfSec();
        persist();
      }
      if (st.bufferEnd && t < st.bufferEnd) return;
      await advanceWindow();
    },
    // Text for the chart chip: only while waiting for a trade or counting down to the next session.
    text() {
      if (!st) return '';
      const t = env.now();
      if (st.waiting) return `${names()}: session over, waiting for your trade to close`;
      if (st.bufferEnd && t < st.bufferEnd) {
        const left = Math.max(1, Math.ceil((st.bufferEnd - t) / env.tfSec()));
        return `${names()}: trade closed, next session in ${left} candle${left === 1 ? '' : 's'}`;
      }
      return ''; // nothing to report: keep the chart clear
    },
  };
}
