// Bottom-right strip under the chart: clock with timezone menu and price-axis auto-fit toggle (TradingView style).
import * as D from './drawings.js';

const ZONES = [
  ['UTC', 'UTC'],
  ['America/New_York', 'New York'],
  ['America/Chicago', 'Chicago (CME exchange)'],
  ['America/Denver', 'Denver'],
  ['America/Los_Angeles', 'Los Angeles'],
  ['America/Sao_Paulo', 'São Paulo'],
  ['Europe/London', 'London'],
  ['Europe/Paris', 'Paris'],
  ['Europe/Berlin', 'Frankfurt'],
  ['Europe/Moscow', 'Moscow'],
  ['Asia/Dubai', 'Dubai'],
  ['Asia/Kolkata', 'Kolkata'],
  ['Asia/Singapore', 'Singapore'],
  ['Asia/Hong_Kong', 'Hong Kong'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'],
  ['Pacific/Auckland', 'Auckland'],
];

function offsetLabel(tz, ms) {
  if (tz === 'UTC') return 'UTC';
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName');
  return (part?.value || '').replace('GMT', 'UTC') || tz;
}

export function initChartBar({ el, tzSelect, getTz, setTz, getNow }) {
  // make sure the hidden top-bar select knows every zone offered here
  ZONES.forEach(([v, t]) => {
    if (![...tzSelect.options].some((o) => o.value === v)) tzSelect.add(new Option(t, v));
  });

  const clock = document.createElement('button');
  clock.className = 'cb-btn cb-clock';
  const auto = document.createElement('button');
  auto.className = 'cb-btn cb-auto on';
  auto.textContent = 'auto';
  auto.title = 'Auto (fits data to screen). Drag the price axis to scale, double-click it to reset';
  auto.onclick = () => (D.isYAuto() ? null : D.setYAuto());
  D.onAutoChange((v) => auto.classList.toggle('on', v));
  el.replaceChildren(Object.assign(document.createElement('span'), { className: 'sp' }), clock, auto);

  function update() {
    const ms = (getNow() || Date.now() / 1000) * 1000;
    const tz = getTz();
    const t = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
    clock.textContent = `${t} ${offsetLabel(tz, ms)}`;
  }

  clock.onclick = (e) => {
    e.stopPropagation();
    document.querySelector('.cb-menu')?.remove();
    const menu = document.createElement('div');
    menu.className = 'cb-menu';
    const ms = (getNow() || Date.now() / 1000) * 1000;
    ZONES.forEach(([v, label]) => {
      const row = document.createElement('div');
      const sel = v === getTz();
      row.className = `cb-row${sel ? ' sel' : ''}`;
      row.innerHTML = `<span class="chk">${sel ? '✓' : ''}</span><span class="lb"></span><span class="off"></span>`;
      row.querySelector('.lb').textContent = label;
      row.querySelector('.off').textContent = offsetLabel(v, ms);
      row.onclick = () => { setTz(v); menu.remove(); update(); };
      menu.append(row);
    });
    document.body.append(menu);
    const r = clock.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${r.top - menu.offsetHeight - 4}px`;
    const off = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  };

  update();
  return update;
}
