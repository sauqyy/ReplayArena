// The race on top of the normal chart: fixed rules, a game timer, a live leaderboard, and result reporting.
// Each player runs their own replay (play, speed, timeframe, drawings); only the clock and the rules are shared.
import './race.css';
import { makeMovable } from '../movable.js';
import { avatar, label, call, clock, esc, money, post, signed, standings, tone } from './api.js';

const $ = (id) => document.getElementById(id);
const race = () => window.__race;
const storeKey = () => `nqx-race:${race().code}:${race().round}:${race().me}:worst`;

export const setupRace = {
  // Called before the chart loads. Returns the replay position to start from.
  rules({ broker, plan, saved, t, fillRulesForm }) {
    const s = race().settings;
    broker.rules = { ...broker.rules, enabled: true, accountSize: s.account, profitTarget: 0, trailingDD: s.drawdown, dailyLoss: 0, trailMode: 'intraday', lockAtStart: false, fixedFloor: !s.trailing };
    if (!saved) {
      // drop what earlier races left in this browser
      Object.keys(localStorage).filter((k) => k.startsWith('nqx-race:') && !k.startsWith(`nqx-race:${race().code}:${race().round}:`)).forEach((k) => localStorage.removeItem(k));
      broker.contract = s.contract;
      broker.reset();
      plan.clear();
      t = s.sessions.length ? plan.begin(s.sessions, race().start_ts) : race().start_ts;
    }
    broker.frozen = true; // until the countdown ends
    document.getElementById('contract').value = broker.contract;
    fillRulesForm();
    return t;
  },

  begin({ broker, pause, afterTrade, chart, toast }) {
    const s = race().settings;
    let view = null;
    let offset = 0; // server clock minus this one
    let worst = Number(localStorage.getItem(storeKey())) || 0;
    let started = false;
    let ended = false;
    let leader = '';

    document.body.classList.add('racing');
    document.body.classList.toggle('racing-sessions', s.sessions.length > 0);
    $('contract').disabled = true;
    document.querySelectorAll('#tab-rules input, #tab-rules select, #tab-rules button').forEach((el) => { el.disabled = true; });
    document.body.insertAdjacentHTML('beforeend', `
      <div id="racebar">
        <div class="rb-time"><small>Game ends in</small><strong id="rb-clock">--:--</strong></div>
        <div><small>Place</small><strong id="rb-place">-</strong></div>
        <div><small>Profit</small><strong id="rb-profit">$0</strong></div>
        <div><small id="rb-roomlabel">Room left</small><strong id="rb-room">-</strong></div>
        <span class="rb-space"></span>
        <button id="rb-board" type="button">Leaderboard</button>
        <button id="rb-leave" type="button">Leave</button>
        <i id="rb-progress"></i>
      </div>
      <div id="raceboard" class="${innerWidth < 800 ? 'hidden' : ''}"><h3>Leaderboard</h3><ol></ol></div>
      <div id="racecover"><div></div></div>`);
    makeMovable($('raceboard'), 'nq-replay-pos-raceboard');
    $('rb-board').onclick = () => $('raceboard').classList.toggle('hidden');
    $('rb-leave').onclick = async () => {
      if (!ended && !confirm('Leave the race? Your current profit stays as your result.')) return;
      await post(`/${race().code}/leave`).catch(() => {});
      location.href = location.pathname;
    };
    // Nothing may move before the start, or one player would see candles early.
    addEventListener('keydown', (e) => {
      if (started) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    chart.resize();

    const cover = (html) => {
      $('racecover').classList.toggle('on', !!html);
      $('racecover').firstElementChild.innerHTML = html;
    };
    cover('<p>Joining the race</p>');

    const report = () => {
      const equity = broker.equity();
      worst = Math.max(worst, broker.rs.peak - equity);
      localStorage.setItem(storeKey(), String(worst));
      const trades = broker.trades;
      return {
        round: race().round,
        equity,
        trades: trades.length,
        wins: trades.filter((t) => t.pnl > 0).length,
        best: trades.length ? Math.max(...trades.map((t) => t.pnl)) : 0,
        worst_drawdown: Math.max(0, worst),
        position: broker.pos ? broker.pos.dir * broker.pos.qty : 0,
        out: broker.rs.status === 'breached',
        final: ended,
      };
    };

    let busy = false;
    const sync = async () => {
      if (busy) return;
      busy = true;
      try {
        view = view && view.status !== 'countdown' ? await post(`/${race().code}/report`, report()) : await call(`/${race().code}`);
        offset = view.now - Date.now() / 1000;
        if (view.status === 'done' || view.round !== race().round) location.href = `?lobby=${race().code}`;
      } catch (e) {
        if (e.status === 404 || e.status === 403) location.href = '?lobby';
      } finally {
        busy = false;
      }
    };

    const paint = () => {
      if (!view?.start_at) return;
      const now = Date.now() / 1000 + offset;
      const left = view.end_at - now;
      if (!started) {
        const wait = view.start_at - now;
        if (wait > 0) return cover(`<strong>${Math.ceil(wait)}</strong><p>${s.contract}, ${money(s.account)} each. Get ready.</p>`);
        started = true;
        broker.frozen = false;
        cover('');
      }
      if (left <= 0 && !ended) {
        ended = true;
        pause();
        broker.flatten(); // open positions close at the last price
        broker.frozen = true;
        afterTrade();
        cover('<strong>Time</strong><p>Positions closed. Collecting results.</p>');
        sync();
      }
      const table = standings(view);
      const mine = table.find((p) => p.me);
      // your own numbers come straight from your chart; the others from the server
      mine.profit = broker.equity() - s.account;
      mine.position = broker.pos ? broker.pos.dir * broker.pos.qty : 0;
      mine.out = broker.rs.status === 'breached';
      table.sort((a, b) => b.profit - a.profit);
      const floor = broker.ddFloor();
      const room = mine.out ? 0 : Math.max(0, broker.equity() - floor);
      $('rb-clock').textContent = clock(left);
      $('rb-clock').classList.toggle('neg', left < 30);
      $('rb-progress').style.width = `${Math.max(0, Math.min(1, left / (view.end_at - view.start_at))) * 100}%`;
      $('rb-place').textContent = `${table.indexOf(mine) + 1} of ${table.length}`;
      $('rb-profit').textContent = signed(mine.profit);
      $('rb-profit').className = tone(mine.profit);
      $('rb-roomlabel').textContent = mine.out ? 'You are out' : 'Room left';
      $('rb-room').textContent = money(room);
      $('rb-room').className = room < s.drawdown * 0.35 ? 'neg' : '';
      $('raceboard').querySelector('ol').innerHTML = table.map((p, i) => `<li class="${p.me ? 'me' : ''} ${p.out ? 'out' : ''}">
        <span>${i + 1}</span>${avatar(p, 'tiny')}<span class="rb-name">${esc(label(p))}<small>${p.out ? 'Out' : p.position ? `${p.position > 0 ? 'Long' : 'Short'} ${Math.abs(p.position)}` : 'Flat'}</small></span>
        <b class="${tone(p.profit)}">${signed(p.profit)}</b></li>`).join('');
      const first = table[0].profit > 0.5 ? table[0] : null;
      if (first && leader && first.name !== leader) toast(first.me ? 'You take the lead' : `${label(first)} takes the lead`);
      if (first) leader = first.name;
    };

    sync().then(paint);
    setInterval(sync, 1000);
    setInterval(paint, 200);
  },
};
