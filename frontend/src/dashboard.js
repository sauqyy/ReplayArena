// Home screen: performance stats computed from the broker's closed trades, plus the trade journal.
import { money, cls } from './format.js';
import { updateButton, wireUpdate } from './update.js';
import { profileCard, wireProfile } from './profile.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function part(t, tz, opts) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(t * 1000));
}

export function computeStats(broker, tz) {
  const trades = broker.trades;
  const start = broker.startBalance;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const sum = (a, f = (t) => t.pnl) => a.reduce((s, t) => s + f(t), 0);
  const gp = sum(wins);
  const gl = Math.abs(sum(losses));

  // Equity after each closed trade, and the worst peak-to-trough drop along it.
  const curve = [start];
  let peak = start;
  let maxDD = 0;
  for (const t of trades) {
    curve.push(curve[curve.length - 1] + t.pnl);
    peak = Math.max(peak, curve[curve.length - 1]);
    maxDD = Math.max(maxDD, peak - curve[curve.length - 1]);
  }

  let bestStreak = 0;
  let worstStreak = 0;
  let run = 0;
  for (const t of trades) {
    run = t.pnl > 0 ? Math.max(run, 0) + 1 : Math.min(run, 0) - 1;
    bestStreak = Math.max(bestStreak, run);
    worstStreak = Math.min(worstStreak, run);
  }

  const byHour = Array(24).fill(0);
  const byDay = Array(7).fill(0);
  for (const t of trades) {
    byHour[Number(part(t.entryT, tz, { hour: '2-digit', hourCycle: 'h23' }))] += t.pnl;
    byDay[WEEKDAYS.indexOf(part(t.entryT, tz, { weekday: 'short' }))] += t.pnl;
  }
  const dayMap = {};
  for (const t of trades) {
    const k = part(t.exitT, tz, { day: '2-digit', month: '2-digit', year: 'numeric' });
    dayMap[k] = (dayMap[k] || 0) + t.pnl;
  }
  const dayList = Object.values(dayMap);
  const dayWinPct = dayList.length ? (dayList.filter((v) => v > 0).length / dayList.length) * 100 : 0;
  const net = sum(trades);
  const pfv = gl ? gp / gl : gp ? 3 : 0;
  const payoffv = wins.length && losses.length && gl ? gp / wins.length / (gl / losses.length) : 0;
  const clamp = (v) => Math.max(0, Math.min(100, v));
  const score = trades.length
    ? [
        ['Win rate', (wins.length / trades.length) * 100],
        ['Profit factor', clamp((pfv / 3) * 100)],
        ['Win / loss', clamp((payoffv / 2) * 100)],
        ['Drawdown', clamp(100 - (maxDD / start) * 1000)],
        ['Recovery', maxDD ? clamp((net / maxDD / 3) * 100) : net > 0 ? 100 : 0],
        ['Consistency', dayWinPct],
      ]
    : ['Win rate', 'Profit factor', 'Win / loss', 'Drawdown', 'Recovery', 'Consistency'].map((n) => [n, 0]);
  const side = (name) => {
    const s = trades.filter((t) => t.side === name);
    return { n: s.length, net: sum(s), win: s.length ? (s.filter((t) => t.pnl > 0).length / s.length) * 100 : 0 };
  };

  return {
    count: trades.length,
    net: sum(trades),
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    profitFactor: gl ? gp / gl : gp ? Infinity : 0,
    expectancy: trades.length ? sum(trades) / trades.length : 0,
    avgWin: wins.length ? gp / wins.length : 0,
    avgLoss: losses.length ? -gl / losses.length : 0,
    best: trades.length ? Math.max(...trades.map((t) => t.pnl)) : 0,
    worst: trades.length ? Math.min(...trades.map((t) => t.pnl)) : 0,
    maxDD,
    gp,
    gl,
    payoff: wins.length && losses.length && gl ? gp / wins.length / (gl / losses.length) : 0,
    avgPoints: trades.length ? trades.reduce((a, t) => a + t.points, 0) / trades.length : 0,
    avgHold: trades.length ? trades.reduce((a, t) => a + (t.exitT - t.entryT), 0) / trades.length : 0,
    bestStreak,
    worstStreak: -worstStreak,
    curve,
    dd: curve.map((v, i) => Math.max(...curve.slice(0, i + 1)) - v),
    dayWinPct,
    days: dayList.length,
    score,
    byHour,
    byDay,
    long: side('Long'),
    short: side('Short'),
  };
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const POS = '#089981';
const NEG = '#f23645';
// window.__matches: this page was opened on a lobby link, so start in the multiplayer section
let activeView = window.__matches ? 'matches' : 'overview';
let drawnView = null; // to animate only when the tab changes, not on every redraw
let marker = null; // where the highlight in the sidebar was, so it can slide from there
let openPop = null; // which sidebar popup is open, kept across redraws

const NAV = [
  ['overview', 'Overview', '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'],
  ['performance', 'Performance', '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>'],
  ['journal', 'Journal', '<path d="M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2zM9 8h6M9 12h6"/>'],
  ['sessions', 'Sessions', '<path d="M3 7h18M3 12h18M3 17h18"/>'],
];
const icon = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const navButton = (id, label, path) => `<button type="button" class="dx-nav${id === activeView ? ' on' : ''}" data-view="${id}" ${id === activeView ? 'aria-current="page"' : ''}>${icon(path)}${label}</button>`;

// Slides the highlight to the open tab and, when the tab changed, brings the new page in.
function animate(el) {
  const on = el.querySelector('.dx-nav.on');
  const bar = el.querySelector('.dx-ind');
  const to = on.offsetTop;
  bar.style.height = `${on.offsetHeight}px`;
  bar.style.transform = `translateY(${marker ?? to}px)`;
  void bar.offsetHeight; // so the move from the old place is animated
  bar.classList.add('moving');
  bar.style.transform = `translateY(${to}px)`;
  marker = to;
  if (drawnView !== null && drawnView !== activeView) el.querySelector('.dx-main').classList.add('enter');
  drawnView = activeView;
}

// The multiplayer section is the lobby screen, placed beside the sidebar. It keeps running while hidden.
function showMatches() {
  document.body.classList.toggle('matches', activeView === 'matches');
  if (activeView !== 'matches') return;
  import('./race/lobby.js').then((lobby) => lobby.openLobby(window.__matches?.code || null, true));
}

// The sidebar's two popups: the player menu and the session setup.
function showPops(el) {
  el.querySelectorAll('[data-pop]').forEach((b) => {
    const on = b.dataset.pop === openPop;
    b.setAttribute('aria-expanded', String(on));
    el.querySelector(`#pop-${b.dataset.pop}`).hidden = !on;
  });
}
const closePops = () => {
  openPop = null;
  const el = document.getElementById('dashboard');
  if (el) showPops(el);
};
document.addEventListener('click', (e) => { if (openPop && !e.target.closest('.dx-pop, [data-pop]')) closePops(); });
document.addEventListener('keydown', (e) => { if (openPop && e.key === 'Escape') closePops(); });

const startLabel = (value) => (value ? `${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(`${value}:00Z`))} UTC` : 'Pick a start date');

function stat(label, value, klass = '', sub = '') {
  return `<div class="dx-stat"><div class="dx-label">${label}</div><div class="dx-val ${klass}">${value}</div>${sub ? `<div class="dx-sub">${sub}</div>` : ''}</div>`;
}

function smooth(pts) {
  if (pts.length < 3) return `M${pts.map((q) => q.join(',')).join(' L')}`;
  let out = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    out += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return out;
}

function equitySvg(curve, start) {
  const W = 1000;
  const H = 300;
  const pad = 10;
  const lo = Math.min(...curve, start);
  const hi = Math.max(...curve, start);
  const span = hi - lo || 1;
  const n = Math.max(curve.length - 1, 1);
  const x = (i) => pad + (i / n) * (W - 2 * pad);
  const y = (v) => (curve.length < 2 ? H / 2 : H - pad - ((v - lo) / span) * (H - 2 * pad));
  const grid = [0, 1, 2, 3].map((k) => { const gy = (pad + (k / 3) * (H - 2 * pad)).toFixed(1); return `<line x1="0" x2="${W}" y1="${gy}" y2="${gy}" stroke="rgba(255,255,255,0.05)" vector-effect="non-scaling-stroke" />`; }).join('');
  const base = `<line x1="0" x2="${W}" y1="${y(start).toFixed(1)}" y2="${y(start).toFixed(1)}" stroke="#3a4547" stroke-dasharray="3 5" vector-effect="non-scaling-stroke" />`;
  if (curve.length < 2) {
    return `<div class="dx-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="dx-svg">${grid}${base}</svg><div class="dx-empty" style="position:absolute;inset:0"><div><b>No closed trades yet</b><br>Your equity curve draws here as you close trades.</div></div></div>`;
  }
  const pts = curve.map((v, i) => [x(i), y(v)]);
  const color = curve[curve.length - 1] >= start ? POS : NEG;
  const line = smooth(pts);
  return `<div class="dx-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="dx-svg">
    <defs><linearGradient id="eqf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.38" /><stop offset="1" stop-color="${color}" stop-opacity="0" /></linearGradient></defs>
    ${grid}${base}
    <path d="${line} L${x(curve.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z" fill="url(#eqf)" />
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linecap="round" style="filter:drop-shadow(0 0 7px ${color})" />
  </svg>${[0, 1, 2, 3].map((k) => `<span class="ylab" style="top:${((pad + (k / 3) * (H - 2 * pad)) / H) * 100}%">${money(hi - (k / 3) * span).replace(/\.00$/, '')}</span>`).join('')}
  <i class="dot" style="left:${(x(curve.length - 1) / W) * 100}%;top:${(y(curve[curve.length - 1]) / H) * 100}%;background:${color}"></i><div class="tip"></div></div>`;
}

function ring(parts, size = 88, w = 9) {
  const r = (size - w) / 2;
  const c = 2 * Math.PI * r;
  const tot = parts.reduce((a, p) => a + p.v, 0) || 1;
  let off = 0;
  const segs = parts
    .map((p) => {
      const len = (p.v / tot) * c;
      const el = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${p.c}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${Math.max(len - 8, 0.01)} ${c}" stroke-dashoffset="${-off - 4}" transform="rotate(-90 ${size / 2} ${size / 2})" />`;
      off += len;
      return len > 0 ? el : '';
    })
    .join('');
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#1e1e1e" stroke-width="${w}" />${segs}</svg>`;
}

function widget(label, big, bigCls, visual, foot) {
  return `<div class="wg"><div class="dx-label">${label}</div><div class="wg-body"><div class="wg-big ${bigCls}">${big}</div>${visual}</div>${foot ? `<div class="dx-sub">${foot}</div>` : ''}</div>`;
}

function radar(score) {
  const S = 300;
  const cx = S / 2;
  const cy = S / 2 + 4;
  const R = 92;
  const n = score.length;
  const pt = (i, f) => [cx + Math.sin((i / n) * 2 * Math.PI) * R * f, cy - Math.cos((i / n) * 2 * Math.PI) * R * f];
  const poly = (f) => score.map((_, i) => pt(i, f).map((v) => v.toFixed(1)).join(',')).join(' ');
  const shape = score.map(([, v], i) => pt(i, v / 100).map((q) => q.toFixed(1)).join(',')).join(' ');
  const labels = score
    .map(([name, v], i) => {
      const [x, y] = pt(i, 1.28);
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="#787b86" font-size="11.5">${name}<tspan x="${x.toFixed(1)}" dy="13" fill="#d1d4dc" font-weight="600">${Math.round(v)}</tspan></text>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${S} ${S}" class="dx-radar">
    ${[0.25, 0.5, 0.75, 1].map((f) => `<polygon points="${poly(f)}" fill="none" stroke="#1e2226" />`).join('')}
    ${score.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${pt(i, 1)[0].toFixed(1)}" y2="${pt(i, 1)[1].toFixed(1)}" stroke="#1e2226" />`).join('')}
    <polygon points="${shape}" fill="rgba(76,125,255,0.28)" stroke="#5b8cff" stroke-width="2.5" stroke-linejoin="round" style="filter:drop-shadow(0 0 8px rgba(91,140,255,0.7))" />
    ${labels}</svg>`;
}

function ddSvg(dd) {
  const W = 1000;
  const H = 70;
  if (dd.length < 2) return '';
  const max = Math.max(...dd, 1);
  const pts = dd.map((v, i) => [(i / (dd.length - 1)) * W, 2 + (v / max) * (H - 8)]);
  const line = smooth(pts);
  return `<div class="dd"><div class="dx-label">Drawdown<span>max ${money(-Math.max(...dd))}</span></div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="dx-svg" style="height:${H}px"><defs><linearGradient id="ddf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f23645" stop-opacity="0" /><stop offset="1" stop-color="#f23645" stop-opacity="0.4" /></linearGradient></defs><path d="${line} L${W},2 L0,2 Z" fill="url(#ddf)" /><path d="${line}" fill="none" stroke="#f23645" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linecap="round" /></svg></div>`;
}

function calendar(trades, tz, refT) {
  const key = (t) => `${part(t, tz, { day: '2-digit' })}/${part(t, tz, { month: '2-digit' })}/${part(t, tz, { year: 'numeric' })}`;
  const days = {};
  for (const t of trades) {
    const k = key(t.exitT);
    days[k] = days[k] || { pnl: 0, n: 0 };
    days[k].pnl += t.pnl;
    days[k].n += 1;
  }
  const ref = trades.length ? trades[trades.length - 1].exitT : refT || Date.now() / 1000;
  const y = Number(part(ref, tz, { year: 'numeric' }));
  const m = Number(part(ref, tz, { month: '2-digit' }));
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const max = Math.max(1, ...Object.values(days).map((v) => Math.abs(v.pnl)));
  const monthNet = Object.entries(days).filter(([k]) => k.slice(3) === `${String(m).padStart(2, '0')}/${y}`).reduce((a, [, v]) => a + v.pnl, 0);
  let cells = [...WEEKDAYS, 'Week'].map((x) => `<div class="cal-h">${x}</div>`).join('');
  const rows = Math.ceil((lead + total) / 7);
  let wk = 0;
  let wn = 0;
  for (let i = 0; i < rows * 7; i++) {
    const d = i - lead + 1;
    if (d < 1 || d > total) {
      cells += '<div class="cal-d empty"></div>';
    } else {
      const v = days[`${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`];
      if (v) { wk += v.pnl; wn += v.n; }
      const shade = v ? `background:rgba(${v.pnl >= 0 ? '8,153,129' : '242,54,69'},${(0.16 + 0.5 * (Math.abs(v.pnl) / max)).toFixed(2)});` : '';
      cells += `<div class="cal-d" style="${shade}"><span>${d}</span>${v ? `<b>${money(v.pnl)}</b><em>${v.n} trade${v.n === 1 ? '' : 's'}</em>` : ''}</div>`;
    }
    if (i % 7 === 6) {
      cells += `<div class="cal-w">${wn ? `<b class="${cls(wk)}">${money(wk)}</b><em>${wn} trade${wn === 1 ? '' : 's'}</em>` : '<span>-</span>'}</div>`;
      wk = 0;
      wn = 0;
    }
  }
  return `<div class="dx-box"><h3>${name}<small>${money(monthNet)} this month</small></h3><div class="cal">${cells}</div></div>`;
}

function split(s) {
  const side = (name, d) => `<div class="dx-row"><span>${name}</span><span>${d.n} trades, ${d.win.toFixed(0)}% won, <b class="${cls(d.net)}">${money(d.net)}</b></span></div>`;
  const tot = s.long.n + s.short.n;
  const lp = tot ? (s.long.n / tot) * 100 : 50;
  return `<div class="dx-split"><i style="width:${lp}%"></i></div>${side('Long', s.long)}${side('Short', s.short)}`;
}

function recentTrades(trades, tz) {
  if (!trades.length) return '<div class="dx-sub">Closed trades are listed here.</div>';
  const when = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t * 1000));
  return `<table class="dx-trades"><thead><tr><th>Closed</th><th>Side</th><th>Points</th><th>P&amp;L</th></tr></thead><tbody>${trades
    .slice(-8)
    .reverse()
    .map((t) => `<tr><td>${when(t.exitT)}</td><td>${t.side} ${t.qty}</td><td class="${cls(t.points)}">${t.points.toFixed(2)}</td><td class="${cls(t.pnl)}">${money(t.pnl)}</td></tr>`)
    .join('')}</tbody></table>`;
}

function barsSvg(values, labels, every = 1) {
  const W = 640;
  const H = 260;
  const top = 22;
  const bot = 26;
  const max = Math.max(...values.map(Math.abs), 1);
  const mid = top + (H - top - bot) / 2;
  const half = (H - top - bot) / 2 - 4;
  const bw = W / values.length;
  const gap = Math.min(10, bw * 0.28);
  let out = `<svg viewBox="0 0 ${W} ${H}" class="dx-bars"><defs><linearGradient id="bgp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1fcfae" /><stop offset="1" stop-color="#08806c" /></linearGradient><linearGradient id="bgn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b8222f" /><stop offset="1" stop-color="#ff5a68" /></linearGradient></defs>
    <line x1="0" x2="${W}" y1="${top}" y2="${top}" stroke="#1a1a1a" /><line x1="0" x2="${W}" y1="${H - bot}" y2="${H - bot}" stroke="#1a1a1a" />
    <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" stroke="#3a3f4a" />
    <text x="2" y="${top - 6}" fill="#787b86" font-size="11">${money(max)}</text><text x="2" y="${H - bot + 14}" fill="#787b86" font-size="11" opacity="0">.</text>`;
  values.forEach((v, i) => {
    const h = (Math.abs(v) / max) * half;
    const yy = v >= 0 ? mid - h : mid;
    out += `<rect x="${(i * bw + gap / 2).toFixed(1)}" y="${yy.toFixed(1)}" width="${(bw - gap).toFixed(1)}" height="${Math.max(h, v ? 1 : 0).toFixed(1)}" rx="5" fill="url(#${v >= 0 ? 'bgp' : 'bgn'})"><title>${labels[i]}: ${money(v)}</title></rect>`;
    if (i % every === 0) out += `<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H - 6}" fill="#787b86" font-size="12" text-anchor="middle">${labels[i]}</text>`;
  });
  return `${out}</svg>`;
}

const dur = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m` : sec >= 60 ? `${Math.round(sec / 60)}m` : `${Math.round(sec)}s`);

// Small in-page dialog; resolves to the input text (or true when there is no input), null if cancelled.
function askModal({ title, text = '', input = null, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'dx-modal';
    m.innerHTML = `<div class="dx-dialog"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${input !== null ? `<input value="${esc(input).replace(/"/g, '&quot;')}" />` : ''}<div class="dx-dact"><button data-x="no">Cancel</button><button data-x="yes" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div></div>`;
    const done = (v) => { m.remove(); resolve(v); };
    const field = m.querySelector('input');
    m.onclick = (e) => { if (e.target === m || e.target.dataset.x === 'no') done(null); };
    m.querySelector('[data-x=yes]').onclick = () => done(field ? field.value : true);
    m.onkeydown = (e) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') done(field ? field.value : true); };
    document.getElementById('dashboard').append(m);
    (field || m.querySelector('[data-x=yes]')).focus();
    field?.select();
  });
}


const hm = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
// Pick 1 or 2 sessions and a start date. Resolves to { ids, value } or null.
const DICE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1" fill="currentColor"/></svg>';
function planModal({ sessions, startValue, buffer, chosen, one, randomStart }) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'dx-modal';
    const picked = new Set(chosen.filter((id) => sessions.some((s) => s.id === id)));
    m.innerHTML = `<div class="dx-dialog plan" role="dialog" aria-label="Backtest by session">
      <h3>Backtest by session</h3>
      <p>Pick up to 2 sessions. When a session ends, the replay jumps to the next one you picked. If a trade is still open, it waits for the trade to close, then adds ${buffer} candles before it jumps.</p>
      <div class="plan-list">${sessions.map((s) => {
        const end = (s.h * 60 + s.m + s.dur) % 1440;
        return `<button type="button" class="plan-opt" data-id="${s.id}" aria-pressed="false"><b>${esc(s.name)}</b><span>${hm(s.h, s.m)} to ${hm(Math.floor(end / 60), end % 60)} New York</span></button>`;
      }).join('')}</div>
      <label class="plan-one"><input type="checkbox" ${one ? 'checked' : ''} /><span><b>One trade per day</b><i>As soon as you close a trade, the replay jumps to the next trading day. The rest of that day is skipped.</i></span></label>
      <div class="plan-err dx-sub"></div>
      <label class="plan-date">Start from (UTC)<span class="plan-daterow"><input type="datetime-local" value="${startValue}" />${randomStart ? `<button type="button" class="plan-rand" title="Pick a random weekday from the data">${DICE} Random date</button>` : ''}</span></label>
      <div class="dx-dact"><button data-x="no">Cancel</button><button data-x="yes" class="primary">Start backtesting</button></div></div>`;
    const done = (v) => { m.remove(); resolve(v); };
    const err = m.querySelector('.plan-err');
    const sync = () => {
      m.querySelectorAll('.plan-opt').forEach((b) => {
        const on = picked.has(b.dataset.id);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on);
      });
      err.textContent = '';
    };
    m.querySelectorAll('.plan-opt').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.id;
        if (picked.has(id)) picked.delete(id);
        else if (picked.size >= 2) { err.textContent = 'You can pick 2 sessions at most. Turn one off first.'; return; }
        else picked.add(id);
        sync();
      };
    });
    m.onclick = (e) => { if (e.target === m || e.target.dataset.x === 'no') done(null); };
    m.querySelector('[data-x=yes]').onclick = () => {
      if (!picked.size) { err.textContent = 'Pick at least 1 session.'; return; }
      done({ ids: sessions.filter((s) => picked.has(s.id)).map((s) => s.id), value: m.querySelector('.plan-date input').value, one: m.querySelector('.plan-one input').checked });
    };
    const rb = m.querySelector('.plan-rand');
    if (rb) rb.onclick = () => { const i = m.querySelector('.plan-date input'); i.value = randomStart(i.value.slice(11, 16)); };
    m.onkeydown = (e) => { if (e.key === 'Escape') done(null); };
    sync();
    document.getElementById('dashboard').append(m);
    m.querySelector('.plan-opt')?.focus();
  });
}

const row = (k, v) => `<div class="dx-row"><span>${k}</span><span>${v}</span></div>`;

export function renderDashboard(el, broker, opts) {
  const { tz, sessions, startValue, hasProgress, onStart, onReset, renderJournal, marketSessions = [], planIds = [], planOne = false, contract = 'NQ', contractLocked = false, randomStart = null, onContract = () => {}, bufferCandles = 5, onStartPlan, onClearPlan } = opts;
  const s = computeStats(broker, tz);
  const info = broker.rulesInfo();
  const pf = s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2);
  const tzName = tz === 'UTC' ? 'UTC' : tz.split('/')[1].replace('_', ' ');
  const curName = esc(sessions.list.find((x) => x.id === sessions.active)?.name ?? '');
  const pct = (v, max) => Math.min(100, Math.max(0, (v / max) * 100));
  const rules =
    info.status === 'off'
      ? '<div class="dx-sub">Rules are off. Turn them on in the Rules tab of the chart screen to track a prop-firm target, drawdown and daily loss.</div>'
      : row('Status', `<b class="${info.status === 'breached' ? 'neg' : 'pos'}">${info.status[0].toUpperCase() + info.status.slice(1)}</b>`) +
        (broker.rules.profitTarget ? row('Profit target', `${money(info.profit)} / ${money(broker.rules.profitTarget)}`) + `<div class="dx-bar"><i style="width:${pct(info.profit, broker.rules.profitTarget)}%"></i></div>` : '') +
        (info.floor != null ? row('Drawdown floor', money(info.floor)) : '') +
        (broker.rules.dailyLoss ? row('Daily loss used', `${money(info.dailyUsed)} / ${money(broker.rules.dailyLoss)}`) + `<div class="dx-bar"><i class="${pct(info.dailyUsed, broker.rules.dailyLoss) > 80 ? 'bad' : ''}" style="width:${pct(info.dailyUsed, broker.rules.dailyLoss)}%"></i></div>` : '') +
        (info.reason ? `<div class="dx-sub">${info.reason}</div>` : '');

  const views = {
    overview: `
      <div class="wgrid">
        ${widget('Net P&amp;L', money(s.net), cls(s.net), '', `${s.count} closed trade${s.count === 1 ? '' : 's'}, balance ${money(broker.balance)}`)}
        ${widget('Trade win %', s.winRate.toFixed(1) + '%', '', ring([{ v: s.count ? s.winRate : 0, c: POS }, { v: s.count ? 100 - s.winRate : 100, c: s.count ? NEG : '#1e1e1e' }]), `<span class="pos">${Math.round((s.winRate / 100) * s.count)} won</span> <span class="neg">${s.count - Math.round((s.winRate / 100) * s.count)} lost</span>`)}
        ${widget('Profit factor', pf, '', ring([{ v: s.gp, c: POS }, { v: s.gl, c: NEG }]), `gross ${money(s.gp)} / ${money(-s.gl)}`)}
        ${widget('Day win %', s.dayWinPct.toFixed(1) + '%', '', ring([{ v: s.dayWinPct, c: POS }, { v: s.days ? 100 - s.dayWinPct : 100, c: s.days ? NEG : '#1e1e1e' }]), `${s.days} trading day${s.days === 1 ? '' : 's'}`)}
        ${widget('Avg win / loss', s.payoff ? s.payoff.toFixed(2) : '0.00', '', '', `<div class="wl"><i class="pos" style="flex:${s.avgWin || 0.0001}"></i><i class="neg" style="flex:${-s.avgLoss || 0.0001}"></i></div><span class="pos">${money(s.avgWin)}</span> <span class="neg">${money(s.avgLoss)}</span>`)}
      </div>
      <div class="dx-grid two">
        <div class="dx-box"><h3>Equity curve<small>after each closed trade</small></h3>${equitySvg(s.curve, broker.startBalance)}${ddSvg(s.dd)}</div>
        <div class="dx-box"><h3>Trader score<small>${s.count ? Math.round(s.score.reduce((a, [, v]) => a + v, 0) / s.score.length) + ' / 100' : 'needs trades'}</small></h3>${radar(s.score)}</div>
      </div>
      <div class="dx-grid two">
        ${calendar(broker.trades, tz, Date.parse(`${startValue}:00Z`) / 1000)}
        <div class="dx-col">
          <div class="dx-box"><h3>Recent trades</h3>${recentTrades(broker.trades, tz)}</div>
          <div class="dx-box"><h3>Prop-firm rules</h3>${rules}</div>
        </div>
      </div>`,
    performance: `
      <div class="dx-strip">
        ${stat('Average win', money(s.avgWin), s.avgWin ? 'pos' : '', `gross profit ${money(s.gp)}`)}
        ${stat('Average loss', money(s.avgLoss), s.avgLoss ? 'neg' : '', `gross loss ${money(-s.gl)}`)}
        ${stat('Best trade', money(s.best), cls(s.best))}
        ${stat('Worst trade', money(s.worst), cls(s.worst))}
        ${stat('Payoff ratio', s.payoff ? s.payoff.toFixed(2) : '0.00', '', 'average win / average loss')}
        ${stat('Average hold', s.count ? dur(s.avgHold) : '-', '', `${s.avgPoints.toFixed(1)} pts per trade`)}
      </div>
      <div class="dx-grid even roomy">
        <div class="dx-box"><h3>P&amp;L by entry hour<small>${tzName}</small></h3>${barsSvg(s.byHour, [...Array(24).keys()].map(String), 3)}</div>
        <div class="dx-box"><h3>P&amp;L by weekday</h3>${barsSvg(s.byDay, WEEKDAYS)}</div>
      </div>
      <div class="dx-grid even roomy">
        <div class="dx-box"><h3>Direction</h3>
          ${split(s)}
        </div>
        <div class="dx-box"><h3>Streaks</h3>
          ${row('Longest win streak', `<b class="pos">${s.bestStreak}</b>`)}
          ${row('Longest loss streak', `<b class="neg">${s.worstStreak}</b>`)}
          ${row('Total trades', s.count)}
        </div>
      </div>`,
    journal: `<div id="d-journal" class="djournal"></div>`,
    matches: '', // the lobby screen covers this area (race/lobby.js)
    sessions: `
      <div class="dx-sgrid">
        ${sessions.list
          .map((x) => {
            const on = x.id === sessions.active;
            return `<div class="dx-scard${on ? ' on' : ''}" data-id="${x.id}">
              <div class="dx-shead"><b>${esc(x.name)}</b>${on ? '<span class="dx-badge">Active</span>' : ''}</div>
              <div class="dx-sstats">
                <div><div class="dx-label">Net P&amp;L</div><div class="${cls(x.net)}">${money(x.net)}</div></div>
                <div><div class="dx-label">Trades</div><div>${x.trades}</div></div>
                <div><div class="dx-label">Balance</div><div>${x.balance == null ? '-' : money(x.balance)}</div></div>
                <div><div class="dx-label">Replay at</div><div>${x.t ? new Date(x.t * 1000).toISOString().slice(0, 10) : '-'}</div></div>
              </div>
              <div class="dx-sact">
                ${on ? '' : '<button data-act="open" class="primary">Switch</button>'}
                <button data-act="ren">Rename</button>
                <button data-act="del" class="danger">Delete</button>
              </div>
            </div>`;
          })
          .join('')}
        <button class="dx-scard dx-snew" data-act="new"><span>+</span>New session</button>
      </div>`,
  };
  const titles = { overview: 'Overview', performance: 'Performance', journal: 'Journal', sessions: 'Sessions' };

  el.innerHTML = `
    <div class="dx">
      <aside class="dx-side" aria-label="Menu">
        <div class="dx-brand"><img src="/mark.svg" alt="">ReplayArena</div>
        ${profileCard(`Net P&amp;L <strong class="${cls(s.net)}">${money(s.net)}</strong>`, updateButton())}
        <div class="dx-navs">
          <i class="dx-ind" aria-hidden="true"></i>
          <nav aria-label="Backtest">${NAV.map(([id, label, path]) => navButton(id, label, path)).join('')}</nav>
          ${window.__phone ? '' : `<nav aria-label="Multiplayer">${navButton('matches', 'Matches', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.500-5.500s5.900 1.900 6.500 5.500M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.800c2 .700 3.200 2.500 3.500 5.200"/>')}</nav>`}
        </div>
        <div class="dx-dock">
          <div class="dx-pop" id="pop-setup" role="group" aria-label="Session setup" hidden>
            <div class="dx-sessions">${sessions.list.map((x) => `<button type="button" data-session="${x.id}" class="${x.id === sessions.active ? 'on' : ''}" aria-pressed="${x.id === sessions.active}">${esc(x.name)}</button>`).join('')}</div>
            <div class="dx-seg" role="group" aria-label="Contract">${[['NQ', '$20 per point'], ['MNQ', '$2 per point']].map(([c, tip]) => `<button type="button" data-contract="${c}" class="${c === contract ? 'on' : ''}" aria-pressed="${c === contract}" ${contractLocked ? 'disabled' : ''} title="${contractLocked ? 'Close your position and cancel orders to switch contract' : `${c}: ${tip}`}">${c}</button>`).join('')}</div>
            <label class="dx-start">Start from (UTC)<span><input id="d-start" type="datetime-local" value="${startValue}" />${randomStart ? `<button type="button" id="d-rand" class="dx-dice" title="Pick a random start date" aria-label="Pick a random start date">${DICE}</button>` : ''}</span></label>
            ${planIds.length ? `<span class="dx-plan" title="Session plan is on">Plan: ${planIds.map((id) => esc(marketSessions.find((m) => m.id === id)?.name ?? id)).join(' + ')}${planOne ? ', 1 trade a day' : ''}<button id="d-planoff" aria-label="Turn off session plan">Stop</button></span>` : ''}
            <div class="dx-links">
              <button type="button" id="d-plan" title="Replay only the sessions you pick">Backtest by session</button>
              <button type="button" id="d-newses">New session</button>
              <button type="button" data-view="sessions">Manage sessions</button>
              ${hasProgress ? '<button type="button" id="d-reset" class="danger">New account</button>' : ''}
            </div>
          </div>
          <button type="button" class="dx-what" data-pop="setup" aria-expanded="false"><span><b>${curName}, ${contract}</b><small id="d-when">${startLabel(startValue)}</small>${planIds.length ? '<small>Session plan on</small>' : ''}</span><span>Change</span></button>
          <button type="button" id="d-go"><span class="dx-coin"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg></span><span><strong>${hasProgress ? 'Continue backtesting' : 'Start backtesting'}</strong><small>${hasProgress ? 'Pick up where you stopped' : 'Replay from the date above'}</small></span></button>
        </div>
      </aside>
      <div class="dx-body"><main class="dx-main">
        ${views[activeView]}
      </main></div>
    </div>`;

  animate(el);
  showMatches();

  // Hover readout on the equity curve.
  const plot = el.querySelector('.dx-plot');
  const tip = plot?.querySelector('.tip');
  if (tip) {
    plot.onmousemove = (e) => {
      const r = plot.getBoundingClientRect();
      const i = Math.round(((e.clientX - r.left) / r.width) * (s.curve.length - 1));
      const k = Math.max(0, Math.min(s.curve.length - 1, i));
      tip.style.display = 'block';
      tip.style.left = `${Math.max(60, Math.min(r.width - 60, e.clientX - r.left))}px`;
      tip.innerHTML = `${k === 0 ? 'Start' : 'Trade ' + k}: <b>${money(s.curve[k])}</b>`;
    };
    plot.onmouseleave = () => { tip.style.display = 'none'; };
  }

  el.querySelectorAll('[data-view]').forEach((b) => {
    b.onclick = () => {
      activeView = b.dataset.view;
      renderDashboard(el, broker, opts);
    };
  });
  showPops(el);
  el.querySelectorAll('[data-pop]').forEach((b) => {
    b.onclick = () => {
      openPop = openPop === b.dataset.pop ? null : b.dataset.pop;
      showPops(el);
    };
  });
  el.querySelectorAll('[data-session]').forEach((b) => {
    b.onclick = () => { if (b.dataset.session !== sessions.active) sessions.onSelect(b.dataset.session); };
  });
  const newSession = async () => {
    closePops();
    const name = await askModal({ title: 'New session', input: `Session ${sessions.list.length + 1}`, ok: 'Create' });
    if (name !== null) sessions.onNew(name.trim());
  };
  el.querySelector('#d-newses').onclick = newSession;
  const when = () => { el.querySelector('#d-when').textContent = startLabel(el.querySelector('#d-start').value); };
  el.querySelector('#d-start').oninput = when;
  el.querySelectorAll('[data-contract]').forEach((b) => { b.onclick = () => onContract(b.dataset.contract); });
  const dice = el.querySelector('#d-rand');
  if (dice) dice.onclick = () => { const i = el.querySelector('#d-start'); i.value = randomStart(i.value.slice(11, 16)); when(); };
  wireProfile(el, () => renderDashboard(el, broker, opts));
  wireUpdate(el);
  el.querySelector('#d-go').onclick = () => onStart(el.querySelector('#d-start').value);
  el.querySelector('#d-plan').onclick = async () => {
    closePops();
    const r = await planModal({ sessions: marketSessions, startValue: el.querySelector('#d-start').value, buffer: bufferCandles, chosen: planIds, one: planOne, randomStart });
    if (r) onStartPlan(r.ids, r.value, r.one);
  };
  const planOff = el.querySelector('#d-planoff');
  if (planOff) planOff.onclick = onClearPlan;
  if (activeView === 'journal') renderJournal(el.querySelector('#d-journal'));
  if (activeView === 'sessions') {
    el.querySelectorAll('[data-act]').forEach((b) => {
      const id = b.closest('.dx-scard')?.dataset.id;
      const cur = sessions.list.find((x) => x.id === id);
      b.onclick = async () => {
        const act = b.dataset.act;
        if (act === 'open') sessions.onSelect(id);
        else if (act === 'new') await newSession();
        else if (act === 'ren') {
          const name = await askModal({ title: 'Rename session', input: cur.name, ok: 'Save' });
          if (name && name.trim()) sessions.onRename(id, name.trim());
        } else if (act === 'del') {
          const yes = await askModal({ title: `Delete "${cur.name}"?`, text: 'Its trades, drawings and journal shots will be removed permanently.', ok: 'Delete', danger: true });
          if (yes !== null) sessions.onDelete(id);
        }
      };
    });
  }
  const reset = el.querySelector('#d-reset');
  if (reset) reset.onclick = onReset;
}
