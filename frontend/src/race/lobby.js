// Race screens outside the chart: create or join, the waiting room, and the results.
import './race.css';
import { findLobby, publishLobby } from '../cloud.js';
import { avatar, label, call, clock, COLORS, esc, money, post, signed, standings, tone } from './api.js';

const SESSIONS = [
  { id: 'asia', name: 'Asia', from: 20, mins: 240 },
  { id: 'london', name: 'London', from: 2, mins: 180 },
  { id: 'ny', name: 'New York AM', from: 9.5, mins: 90 },
  { id: 'nypm', name: 'NY PM', from: 13.5, mins: 150 },
];
const PRESETS = [
  { id: 'sprint', name: 'Sprint', text: '5 minutes, any hour', set: { duration: 5, sessions: [], account: 50000, drawdown: 2000, trailing: true } },
  { id: 'open', name: 'New York open', text: '15 minutes on the morning session', set: { duration: 15, sessions: ['ny'], account: 50000, drawdown: 2000, trailing: true } },
  { id: 'prop', name: 'Prop firm test', text: '45 minutes, $100k account', set: { duration: 45, sessions: ['ny', 'nypm'], account: 100000, drawdown: 3000, trailing: true } },
];
const cfg = { ...PRESETS[1].set, contract: 'NQ', max: 4, date: null };

let root;
let timer = null;
let server = {}; // /api/config: desktop app or invited guest, and the online address
let invited = null; // the lobby a guest was invited to
const $ = (s) => root.querySelector(s);
const show = (html) => {
  // the moving background is put in once, so it does not restart when the screen changes
  if (!root.querySelector('.lb-glow')) root.innerHTML = '<div class="lb-glow" aria-hidden="true"><div><i></i><i></i><i></i></div></div><div class="lb-screen"></div>';
  root.querySelector('.lb-screen').innerHTML = `<header class="lb-bar"><b><img src="/mark.svg" alt="">ReplayArena</b>${server.guest ? '' : `<a href="${location.pathname}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Back to my backtest</a>`}</header><main>${html}</main>`;
};
const stop = () => { clearInterval(timer); timer = null; };
const dayBars = (sessions) => SESSIONS.map((s) => `<i class="${!sessions.length || sessions.includes(s.id) ? 'on' : ''}" style="left:${(((s.from + 6) % 24) / 24) * 100}%;width:${(s.mins / 1440) * 100}%"></i>`).join('');
const rules = (s) => `<dl>
  <dt>Game length</dt><dd>${s.duration} min</dd>
  <dt>Sessions</dt><dd>${s.sessions.length ? SESSIONS.filter((x) => s.sessions.includes(x.id)).map((x) => x.name).join(', ') : 'No restriction'}</dd>
  <dt>Account</dt><dd>${money(s.account)}</dd>
  <dt>Max drawdown</dt><dd>${money(s.drawdown)}, ${s.trailing ? 'trailing' : 'fixed'}</dd>
  <dt>Contract</dt><dd>${s.contract}</dd>
  <dt>Start date</dt><dd>${s.date ?? 'Random, same for all'}</dd>
  <dt>Players</dt><dd>Up to ${s.max}</dd>
</dl>`;

// `embedded`: inside the dashboard's Matches tab. Guests get the whole page instead.
export async function openLobby(code, embedded = false) {
  if (root) return; // already open; it keeps its place while other tabs are shown
  root = document.createElement('div');
  root.id = 'lobby';
  server = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  invited = server.guest ? code?.toUpperCase() : null;
  if (embedded) root.className = 'embedded';
  else document.body.classList.add('in-lobby');
  document.body.append(root);
  if (code) enter(code);
  else setup();
}

/* ---------- create or join ---------- */
const seg = (key, options) => options.map(([v, label]) => `<button type="button" data-k="${key}" data-v="${v}">${label}</button>`).join('');

function setup(message = '') {
  stop();
  if (server.guest) {
    show(`<div class="center"><h1>You are out of the lobby</h1><p class="lb-error" role="alert">${esc(message)}</p><button class="primary" id="back">Join again</button></div>`);
    $('#back').onclick = () => enter(invited);
    return;
  }
  history.replaceState(null, '', '?lobby');
  // two choices in the middle: start a lobby, or join one with its code
  show(`
    <div class="choose">
      <h1>Race your friends<br>on the same chart</h1>
      <p>Everyone starts at the same candle with their own account. The most profit when the clock runs out wins.</p>
      <p class="lb-error" role="alert">${esc(message)}</p>
      <div class="ways">
        <section class="panel way"><h2>Create a lobby</h2><p>Set the rules, then send your friends the code.</p><button type="button" class="primary wide" id="new">Create lobby</button></section>
        <section class="panel way"><h2>Join a lobby</h2><p>${server.app ? 'Enter your friend’s code, or paste their invite link.' : 'Enter the code your friend sent you.'}</p><form class="join"><input name="code" placeholder="${server.app ? 'Code or link' : 'Code'}" aria-label="Invite code or link" autocomplete="off" required><button>Join lobby</button></form></section>
      </div>
    </div>`);
  $('#new').onclick = () => configure();
  $('.join').onsubmit = async (e) => {
    e.preventDefault();
    const text = e.target.elements.code.value.trim();
    const isLink = /^https?:\/\//i.test(text);
    // a friend's computer serves their game, so their link opens it
    if (!server.app) return isLink ? void (location.href = text) : enter(text.toUpperCase());
    if (isLink) return visit(text);
    const code = text.toUpperCase();
    // not a lobby of this computer: ask where the code leads
    if ((await fetch(`/api/lobby/${encodeURIComponent(code)}`).catch(() => null))?.status === 404) {
      const link = await findLobby(code).catch(() => null);
      if (link) return visit(link);
    }
    enter(code);
  };
}

async function visit(url) {
  const r = await fetch('/api/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }).catch(() => null);
  const error = root.querySelector('.lb-error');
  if (error) error.textContent = r?.ok ? '' : ((await r?.json().catch(() => null))?.detail ?? 'Could not open that game.');
}

// The rules of a new lobby.
function configure() {
  show(`
    <button type="button" id="back">Back</button>
    <div class="head"><h1>Set up your lobby</h1></div>
    <p class="lb-error" role="alert"></p>
    <div class="presets">${PRESETS.map((p) => `<button type="button" class="preset" data-preset="${p.id}"><strong>${p.name}</strong><span>${p.text}</span><div class="day">${dayBars(p.set.sessions)}</div></button>`).join('')}</div>
    <div class="cols">
      <div class="stack">
        <div class="panel"><h2>Game length</h2>
          <div class="seg">${seg('duration', [[5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '60 min']])}<label class="custom">Custom <input type="number" id="duration" min="1" max="240"> min</label></div>
        </div>
        <div class="panel"><h2>Trading sessions</h2>
          <div class="day" id="day" aria-hidden="true"></div>
          <div class="hours"><span>18:00</span><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00 New York</span></div>
          <div class="seg"><button type="button" data-s="">No restriction</button>${SESSIONS.map((s) => `<button type="button" data-s="${s.id}">${s.name}</button>`).join('')}</div>
        </div>
        <div class="pair">
          <div class="panel"><h2>Account size</h2><div class="seg">${seg('account', [[25000, '$25k'], [50000, '$50k'], [100000, '$100k']])}<label class="custom">$ <input type="number" id="account" min="1000" step="1000" aria-label="Account size"></label></div></div>
          <div class="panel"><h2>Max drawdown</h2><div class="seg"><label class="custom">$ <input type="number" id="drawdown" min="100" step="100" aria-label="Max drawdown"></label>${seg('trailing', [['true', 'Trails peak'], ['false', 'Fixed']])}</div></div>
          <div class="panel"><h2>Contract</h2><div class="seg">${seg('contract', [['NQ', 'NQ'], ['MNQ', 'MNQ']])}</div></div>
          <div class="panel"><h2>Players</h2><div class="seg">${seg('max', [[2, '2'], [4, '4'], [8, '8']])}</div></div>
        </div>
        <div class="panel"><h2>Start date</h2><div class="seg"><label class="custom"><input type="date" id="date" aria-label="Start date"></label><span class="hint">Leave empty for a random day nobody knows.</span></div></div>
      </div>
      <aside class="panel"><h2>Lobby rules</h2><div id="rules"></div><button class="primary wide" id="create">Create lobby</button></aside>
    </div>`);

  const same = (a, b) => (Array.isArray(a) ? a.length === b.length && a.every((x) => b.includes(x)) : a === b);
  const paint = () => {
    root.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-pressed', String(String(cfg[b.dataset.k]) === b.dataset.v)));
    root.querySelectorAll('[data-s]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s ? cfg.sessions.includes(b.dataset.s) : !cfg.sessions.length)));
    root.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(Object.entries(PRESETS.find((p) => p.id === b.dataset.preset).set).every(([k, v]) => same(cfg[k], v)))));
    $('#day').innerHTML = dayBars(cfg.sessions);
    for (const k of ['duration', 'account', 'drawdown']) $(`#${k}`).value = cfg[k];
    $('#date').value = cfg.date ?? '';
    $('#rules').innerHTML = rules(cfg);
  };
  root.querySelectorAll('[data-k], [data-s], [data-preset]').forEach((b) => {
    b.onclick = () => {
      const { k, v, s, preset } = b.dataset;
      if (preset) Object.assign(cfg, structuredClone(PRESETS.find((p) => p.id === preset).set));
      if (k) cfg[k] = k === 'trailing' ? v === 'true' : Number.isNaN(Number(v)) ? v : Number(v);
      if (s !== undefined) cfg.sessions = !s ? [] : cfg.sessions.includes(s) ? cfg.sessions.filter((x) => x !== s) : [...cfg.sessions, s];
      paint();
    };
  });
  const limits = { duration: [1, 240], account: [1000, 1000000], drawdown: [100, 1000000] };
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    $(`#${k}`).onchange = (e) => {
      cfg[k] = Math.round(Math.max(lo, Math.min(hi, Number(e.target.value) || cfg[k])));
      paint();
    };
  }
  $('#date').onchange = (e) => { cfg.date = e.target.value || null; paint(); };
  $('#create').onclick = async () => {
    try {
      // a new lobby gets a new link: the old one is closed
      if (server.app && server.online) {
        await fetch('/api/online', { method: 'DELETE' }).catch(() => {});
        server.online = null;
      }
      enter((await post('', cfg)).code);
    } catch (e) {
      $('.lb-error').textContent = e.message;
    }
  };
  $('#back').onclick = () => setup();
  paint();
}

/* ---------- waiting room, live standings, results ---------- */
async function enter(code) {
  stop();
  let view;
  try {
    view = await post(`/${encodeURIComponent(code)}/join`);
  } catch (e) {
    return setup(e.message);
  }
  code = view.code;
  history.replaceState(null, '', `?lobby=${code}`);
  let screen = '';
  const update = (next) => {
    view = next;
    const me = view.players.find((p) => p.name === view.me);
    if ((view.status === 'countdown' || view.status === 'running') && !me.final) {
      stop();
      location.href = `?race=${view.code}`;
      return;
    }
    const want = view.status === 'waiting' ? 'room' : view.status === 'done' ? 'results' : 'live';
    if (want === 'room') {
      if (screen !== 'room') drawRoom(view, update);
      paintRoom(view);
    } else {
      drawStandings(view, update);
    }
    screen = want;
  };
  update(view);
  timer = setInterval(async () => {
    try {
      update(await call(`/${code}`));
    } catch (e) {
      if (e.status === 404 || e.status === 403) setup('That lobby has closed.');
    }
  }, 1000);
}

function drawRoom(view, update) {
  const { code } = view;
  const { online } = server;
  const link = online ? `${online.url}/?lobby=${code}&key=${online.key}` : `${location.origin}${location.pathname}?lobby=${code}`;
  const offline = server.app && !online;
  const hint = online ? `Send this link to your friends. ${online.url.includes('pinggy') ? 'It works for 60 minutes. They press “Enter site” on the first page.' : 'It works until you close the app.'} Anyone who has it can join.`
    : offline ? 'Press Play online to get a link your friends can open from anywhere.'
      : server.guest ? 'You are in. The host starts the game.'
        : /^(localhost|127\.)/.test(location.hostname) ? 'This link only works on this computer. Open the app by your computer’s network address to invite others.' : esc(link);
  const invite = offline ? '<button id="host">Play online</button>' : server.guest ? '' : '<button id="copy">Copy invite link</button>';
  show(`
    <div class="head">
      <div><p>Invite code</p><div class="code"><div class="tiles">${[...code].map((c) => `<span>${esc(c)}</span>`).join('')}</div>${invite}</div>
        <p class="hint">${hint}</p></div>
      <button id="leave">Leave lobby</button>
    </div>
    <div class="cols">
      <div>
        <div class="seats" id="seats"></div>
        <div class="panel chat"><h2>Lobby chat</h2><ul id="msgs"></ul><form id="chatform"><input id="say" maxlength="120" autocomplete="off" placeholder="Message" aria-label="Message"><button>Send</button></form></div>
      </div>
      <aside class="panel"><h2>Lobby rules</h2>${rules(view.settings)}<div id="actions"></div><p class="lb-error" role="alert"></p></aside>
    </div>`);
  // the host notes where this code leads, so a friend with the app can join with the code alone
  if (online && server.app && view.players.some((p) => p.name === view.me && p.host)) {
    publishLobby(code, link).then(() => {
      $('.hint')?.append(' A friend with the app can also join with just the code.');
    }).catch(() => {}); // the link above still works
  }
  const fail = (e) => { $('.lb-error').textContent = e.message; };
  if ($('#host')) {
    $('#host').onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Getting a link…';
      const r = await fetch('/api/online', { method: 'POST' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        e.target.disabled = false;
        e.target.textContent = 'Play online';
        return fail(new Error(data.detail ?? 'Could not get an online link.'));
      }
      server.online = data;
      drawRoom(view, update);
      paintRoom(view);
    };
  } else if ($('#copy')) {
    $('#copy').onclick = (e) => {
      const done = () => { e.target.textContent = 'Copied'; };
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, () => prompt('Copy this link', link));
      else prompt('Copy this link', link); // plain http on a network address has no clipboard access
    };
  }
  $('#leave').onclick = async () => {
    stop();
    await post(`/${code}/leave`).catch(() => {});
    setup();
  };
  $('#chatform').onsubmit = (e) => {
    e.preventDefault();
    const text = $('#say').value.trim();
    if (!text) return;
    $('#say').value = '';
    post(`/${code}/chat`, { text }).then(update, fail);
  };
  $('#actions').onclick = (e) => {
    if (e.target.id === 'go') post(`/${code}/start`).then(update, fail);
    if (e.target.id === 'ready') post(`/${code}/ready`, { ready: e.target.dataset.ready !== 'true' }).then(update, fail);
  };
}

function paintRoom(view) {
  const players = view.players.map((p, i) => ({ ...p, color: COLORS[i % COLORS.length] }));
  const me = players.find((p) => p.name === view.me);
  const canStart = players.length > 1 && players.every((p) => p.ready);
  const set = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
  set($('#seats'), players.map((p) => `<div class="seat ${p.ready ? 'ready' : ''}">${avatar(p, 'big')}<b>${esc(label(p))}${p.host ? ' (host)' : ''}</b><small>${p.ready ? 'Ready' : 'Not ready'}</small></div>`).join('')
    + '<div class="seat empty">Open seat</div>'.repeat(Math.max(0, view.settings.max - players.length)));
  set($('#msgs'), view.chat.map(([name, text]) => `<li>${avatar(players.find((p) => p.name === name) ?? { name, color: '#666' }, 'tiny')}<b>${esc(label(players.find((p) => p.name === name) ?? { name }))}</b><span>${esc(text)}</span></li>`).join('') || '<li>Say hi while everyone joins.</li>');
  set($('#actions'), me.host
    ? `<button class="primary wide" id="go" ${canStart ? '' : 'disabled'}>Start game</button><p class="hint">${canStart ? 'Everyone is ready.' : players.length < 2 ? 'Waiting for a second player.' : 'Waiting for everyone to be ready.'}</p>`
    : `<button class="primary wide" id="ready" data-ready="${me.ready}">${me.ready ? 'Ready. Click to undo' : 'I am ready'}</button><p class="hint">The host starts the game.</p>`);
}

function drawStandings(view, update) {
  const done = view.status === 'done';
  const s = view.settings;
  const table = standings(view);
  const winner = table[0];
  const podium = [table[1], table[0], table[2]].filter(Boolean);
  const all = [0, ...table.flatMap((p) => p.history.map(([, v]) => v - s.account))];
  const lo = Math.min(...all) - 50;
  const hi = Math.max(...all) + 50;
  const length = s.duration * 60;
  const y = (v) => 218 - ((v - lo) / (hi - lo)) * 216;
  const line = (p) => `<polyline points="${[[0, s.account], ...p.history].map(([t, v]) => `${((Math.min(t, length) / length) * 800).toFixed(1)},${y(v - s.account).toFixed(1)}`).join(' ')}" fill="none" stroke="${p.color}" stroke-width="${p.me ? 3 : 1.6}" stroke-linejoin="round"/>`;
  show(`
    <div class="center">${done
      ? `<h1>${winner.me ? 'You win' : `${esc(label(winner))} wins`}</h1><p>${winner.profit > 0 ? `${signed(winner.profit)} on a ${money(s.account)} account.` : 'Nobody made a profit. This one lost the least.'}</p>`
      : `<h1>${clock(view.end_at - view.now)}</h1><p>You are finished. Waiting for the others.</p>`}</div>
    <div class="podium">${podium.map((p) => {
      const n = table.indexOf(p) + 1;
      return `<div class="step" style="--c:${n === 1 ? '#e9c46a' : p.color};--h:${[170, 120, 90][n - 1]}px">${avatar(p, 'big')}<b>${esc(label(p))}</b><span class="${tone(p.profit)}">${signed(p.profit)}</span><div class="block ${done ? '' : 'still'}"><strong>${n}</strong></div></div>`;
    }).join('')}</div>
    <div class="panel table"><table>
      <thead><tr><th>Player</th><th>Profit</th><th>Trades</th><th>Win rate</th><th>Best trade</th><th>Worst drawdown</th></tr></thead>
      <tbody>${table.map((p) => `<tr><td>${avatar(p, 'tiny')}${esc(label(p))}${p.out ? ' (out)' : ''}</td><td class="${tone(p.profit)}">${signed(p.profit)}</td><td>${p.trades}</td>
        <td>${p.trades ? `${Math.round((p.wins / p.trades) * 100)}%` : '-'}</td><td>${p.trades ? signed(p.best) : '-'}</td><td>${money(p.worst_drawdown)}</td></tr>`).join('')}</tbody></table></div>
    <div class="panel chartbox"><h2>How the game went</h2>
      <svg viewBox="0 0 800 220" role="img" aria-label="Profit of every player over the game"><path d="M0 ${y(0).toFixed(1)}H800" stroke="rgba(255,255,255,.2)" stroke-dasharray="4 4"/>${table.map(line).join('')}</svg>
      <div class="legend">${table.map((p) => `<span style="--c:${p.color}">${esc(label(p))}</span>`).join('')}</div>
    </div>
    ${done ? '<div class="actions"><button class="primary" id="again">Play again</button><button id="new">New lobby</button></div>' : ''}`);
  if (!done) return;
  stop();
  $('#again').onclick = async () => {
    await post(`/${view.code}/again`).catch(() => {});
    enter(view.code);
  };
  $('#new').onclick = async () => {
    await post(`/${view.code}/leave`).catch(() => {});
    setup();
  };
  // someone else may press "Play again": follow them back to the waiting room
  timer = setInterval(async () => {
    const next = await call(`/${view.code}`).catch(() => null);
    if (next && next.round !== view.round) { stop(); enter(view.code); }
  }, 2000);
}
