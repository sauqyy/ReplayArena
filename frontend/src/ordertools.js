// TradingView-style order entry: Sell/Buy box, right-click order menu, order ticket,
// and draggable order / position tags drawn over the chart.
import { roundTick } from './trading.js';
import { money } from './format.js';

const PANE = 'candle_pane';
const TICK = 0.25;
const DEFAULT_TP_PTS = 20;
const DEFAULT_SL_PTS = 10;

const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter((x) => x != null));
  return el;
};
const fx = (n) => n.toFixed(2);

export function initOrderTools({ chart, chartEl, wrapEl, broker, toast, apply }) {
  const yToPrice = (y) => chart.convertFromPixel([{ x: 0, y }], { paneId: PANE })?.[0]?.value;
  const priceToY = (v) => chart.convertToPixel({ value: v }, { paneId: PANE })?.y;
  const dirOf = (side) => (side === 'buy' ? 1 : -1);
  const qtyVal = () => Math.max(1, parseInt(document.getElementById('qty').value, 10) || 1);

  // ---------- placing orders ----------
  // Returns an error message when the order is on the wrong side of the market.
  function check(side, type, px) {
    const L = broker.last;
    if (type === 'market') return null;
    const buy = side === 'buy';
    const ok = type === 'limit' ? (buy ? px < L : px > L) : buy ? px > L : px < L;
    if (ok) return null;
    return `${side} ${type} must be ${(type === 'limit') === buy ? 'below' : 'above'} the last price (${fx(L)})`;
  }

  function placeOrder({ side, type, qty, price, slPts = 0, tpPts = 0 }) {
    if (broker.last == null) return toast('No price yet'), false;
    if (broker.locked) return toast('Trading is locked: ' + broker.rs.reason + '. Reset to start again.'), false;
    if (type === 'market') broker.market(side, qty, slPts, tpPts);
    else {
      if (!(price > 0)) return toast('Enter a price'), false;
      const err = check(side, type, price);
      if (err) return toast(err), false;
      broker.place(type, side, qty, price, slPts, tpPts);
    }
    apply();
    return true;
  }
  const market = (side) => placeOrder({ side, type: 'market', qty: qtyVal() });

  // ---------- Sell / Buy box (top left) ----------
  const btnSell = document.getElementById('btn-sell');
  const btnBuy = document.getElementById('btn-buy');
  btnSell.onclick = () => market('sell');
  btnBuy.onclick = () => market('buy');
  function refresh() {
    const px = broker.last;
    const t = px == null ? '-' : fx(px);
    btnSell.innerHTML = `<span>Sell</span><b>${t}</b>`;
    btnBuy.innerHTML = `<span>Buy</span><b>${t}</b>`;
  }
  const qtyEl = document.getElementById('qty');
  const step = (n) => {
    qtyEl.value = Math.max(1, (Number(qtyEl.value) || 1) + n);
    qtyEl.dispatchEvent(new Event('change', { bubbles: true }));
  };
  document.getElementById('qty-dn').onclick = () => step(-1);
  document.getElementById('qty-up').onclick = () => step(1);

  // ---------- order ticket ----------
  const T = { open: false, side: 'buy', type: 'limit', price: 0, qty: 1, tpOn: false, tpPts: DEFAULT_TP_PTS, slOn: false, slPts: DEFAULT_SL_PTS };
  const entryPx = () => (T.type === 'market' ? broker.last : T.price);
  const tpPrice = () => entryPx() + dirOf(T.side) * T.tpPts;
  const slPrice = () => entryPx() - dirOf(T.side) * T.slPts;

  const el = {};
  const field = (label, input) => h('label', { class: 'ot-field' }, h('span', {}, label), input);
  const num = (step = TICK) => h('input', { type: 'number', step, class: 'ot-in' });
  el.sellTab = h('button', { class: 'ot-side sell', onclick: () => setT({ side: 'sell' }) });
  el.buyTab = h('button', { class: 'ot-side buy', onclick: () => setT({ side: 'buy' }) });
  el.types = ['market', 'limit', 'stop'].map((k) =>
    h('button', { class: 'ot-type', onclick: () => setT({ type: k }) }, k[0].toUpperCase() + k.slice(1)),
  );
  el.price = num();
  el.priceField = field('Price', el.price);
  el.qty = num(1);
  el.qty.min = 1;
  el.tpOn = h('input', { type: 'checkbox', class: 'ot-chk' });
  el.tpPx = num();
  el.tpTicks = num(1);
  el.slOn = h('input', { type: 'checkbox', class: 'ot-chk' });
  el.slPx = num();
  el.slTicks = num(1);
  el.rr = h('div', { class: 'ot-rr' });
  el.submit = h('button', { class: 'ot-submit' });
  el.title = h('span', {});
  const exit = (name, on, px, ticks) =>
    h('div', { class: 'ot-exit' }, h('label', { class: 'ot-exhead' }, on, name), h('div', { class: 'ot-pair' }, px, ticks));
  el.root = h(
    'div',
    { class: 'ot-ticket hidden' },
    h('div', { class: 'ot-head' }, el.title, h('button', { class: 'ot-close', onclick: () => closeTicket() }, '×')),
    h('div', { class: 'ot-sides' }, el.sellTab, el.buyTab),
    h('div', { class: 'ot-types' }, ...el.types),
    el.priceField,
    field('Quantity (contracts)', el.qty),
    h('div', { class: 'ot-sec' }, 'Exits  ', h('small', {}, 'price · ticks')),
    exit('Take profit', el.tpOn, el.tpPx, el.tpTicks),
    exit('Stop loss', el.slOn, el.slPx, el.slTicks),
    el.rr,
    el.submit,
  );
  wrapEl.append(el.root);

  function setT(patch) {
    if (patch.type && patch.type !== 'market' && T.type === 'market') patch.price ??= roundTick(broker.last);
    Object.assign(T, patch);
    syncTicket();
  }

  function syncTicket() {
    if (!T.open) return;
    const buy = T.side === 'buy';
    const px = broker.last == null ? '-' : fx(broker.last);
    el.title.textContent = `Order · ${broker.contract}`;
    el.sellTab.innerHTML = `<span>Sell</span><b>${px}</b>`;
    el.buyTab.innerHTML = `<span>Buy</span><b>${px}</b>`;
    el.sellTab.classList.toggle('on', !buy);
    el.buyTab.classList.toggle('on', buy);
    ['market', 'limit', 'stop'].forEach((k, i) => el.types[i].classList.toggle('on', T.type === k));
    el.priceField.classList.toggle('hidden', T.type === 'market');
    const set = (input, v) => {
      if (document.activeElement !== input) input.value = v;
    };
    set(el.price, T.price || '');
    set(el.qty, T.qty);
    el.tpOn.checked = T.tpOn;
    el.slOn.checked = T.slOn;
    el.tpPx.disabled = el.tpTicks.disabled = !T.tpOn;
    el.slPx.disabled = el.slTicks.disabled = !T.slOn;
    set(el.tpPx, fx(tpPrice()));
    set(el.tpTicks, Math.round(T.tpPts / TICK));
    set(el.slPx, fx(slPrice()));
    set(el.slTicks, Math.round(T.slPts / TICK));
    el.rr.textContent = T.tpOn && T.slOn ? `Risk / Reward  ${(T.tpPts / T.slPts).toFixed(2)}` : '';
    const label = T.type === 'market' ? 'MARKET' : `${fx(T.price || 0)} ${T.type.toUpperCase()}`;
    el.submit.className = `ot-submit ${T.side}`;
    el.submit.innerHTML = `<b>${buy ? 'Buy' : 'Sell'}</b><span>${T.qty} ${broker.contract} @ ${label}</span>`;
  }

  const read = (input) => parseFloat(input.value);
  el.price.oninput = () => {
    T.price = read(el.price) || 0;
    syncTicket();
  };
  el.price.onchange = () => {
    T.price = roundTick(T.price);
    el.price.value = T.price;
    syncTicket();
  };
  el.qty.oninput = () => {
    T.qty = Math.max(1, parseInt(el.qty.value, 10) || 1);
    syncTicket();
  };
  el.tpOn.onchange = () => setT({ tpOn: el.tpOn.checked });
  el.slOn.onchange = () => setT({ slOn: el.slOn.checked });
  // Editing an exit price or tick count both just set the distance from the entry.
  const dist = (pts) => (pts > 0 ? roundTick(pts) : null);
  el.tpPx.onchange = () => ((v) => (v ? setT({ tpPts: v }) : syncTicket()))(dist((read(el.tpPx) - entryPx()) * dirOf(T.side)));
  el.slPx.onchange = () => ((v) => (v ? setT({ slPts: v }) : syncTicket()))(dist((entryPx() - read(el.slPx)) * dirOf(T.side)));
  el.tpTicks.onchange = () => ((v) => (v ? setT({ tpPts: v }) : syncTicket()))(dist(read(el.tpTicks) * TICK));
  el.slTicks.onchange = () => ((v) => (v ? setT({ slPts: v }) : syncTicket()))(dist(read(el.slTicks) * TICK));
  el.submit.onclick = () => {
    const ok = placeOrder({
      side: T.side,
      type: T.type,
      qty: T.qty,
      price: T.price,
      slPts: T.slOn ? T.slPts : 0,
      tpPts: T.tpOn ? T.tpPts : 0,
    });
    if (ok) {
      toast(T.type === 'market' ? 'Order filled' : 'Order placed');
      closeTicket();
    }
  };

  // `from` ({ side, tpPts, slPts }) prefills the ticket from a long/short drawing instead of guessing the side from the price.
  function openTicket(price, from) {
    const L = broker.last;
    if (from && price != null && L != null) {
      const px = roundTick(price);
      Object.assign(T, { side: from.side, type: (from.side === 'buy') === (px < L) ? 'limit' : 'stop', price: px });
      if (from.tpPts > 0) Object.assign(T, { tpOn: true, tpPts: roundTick(from.tpPts) });
      if (from.slPts > 0) Object.assign(T, { slOn: true, slPts: roundTick(from.slPts) });
    } else if (price != null && L != null) {
      // Default to the side that makes a valid limit order at that price.
      Object.assign(T, { type: 'limit', side: price < L ? 'buy' : 'sell', price: roundTick(price) });
    } else if (T.type !== 'market' && !T.price) T.price = roundTick(L ?? 0);
    T.qty = qtyVal();
    T.open = true;
    el.root.classList.remove('hidden');
    syncTicket();
  }
  function closeTicket() {
    T.open = false;
    el.root.classList.add('hidden');
  }

  // ---------- right-click menu ----------
  let menuEl = null;
  const closeMenu = () => {
    menuEl?.remove();
    menuEl = null;
  };
  let cursorY = null;
  chartEl.addEventListener('pointermove', (e) => {
    cursorY = e.clientY - chartEl.getBoundingClientRect().top;
  });
  const cursorPrice = () => (cursorY == null ? broker.last : yToPrice(cursorY));

  chartEl.addEventListener(
    'contextmenu',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const L = broker.last;
      const raw = yToPrice(e.clientY - chartEl.getBoundingClientRect().top);
      if (raw == null || L == null) return;
      const px = roundTick(raw);
      closeMenu();
      const q = qtyVal();
      const name = broker.contract;
      const above = px > L;
      const item = (label, onclick, sc = '') =>
        h('div', { class: 'tvrow', onclick: () => (closeMenu(), onclick()) }, h('span', { class: 'lb' }, label), h('span', { class: 'sc' }, sc));
      const quick = (side, type) =>
        item(`${side === 'buy' ? 'Buy' : 'Sell'} ${q} ${name} @ ${fx(px)} ${type}`, () => placeOrder({ side, type, qty: q, price: px }));
      menuEl = h(
        'div',
        { class: 'tvpop' },
        h(
          'div',
          { class: 'tvmenu' },
          item(`Copy price ${fx(px)}`, () => navigator.clipboard?.writeText(fx(px)).catch(() => {})),
          h('div', { class: 'tvsep' }),
          // Above the market: sell limit / buy stop. Below it: buy limit / sell stop.
          above ? quick('sell', 'limit') : quick('buy', 'limit'),
          above ? quick('buy', 'stop') : quick('sell', 'stop'),
          item(`Add order on ${name} at ${fx(px)}...`, () => openTicket(px), 'Shift + T'),
        ),
      );
      document.body.append(menuEl);
      const w = menuEl.offsetWidth;
      const hh = menuEl.offsetHeight;
      menuEl.style.left = `${Math.max(4, Math.min(e.clientX, innerWidth - w - 4))}px`;
      menuEl.style.top = `${Math.max(4, Math.min(e.clientY, innerHeight - hh - 4))}px`;
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (menuEl && !menuEl.contains(e.target)) closeMenu();
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenu();
      return;
    }
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.shiftKey && e.code === 'KeyT') {
      e.preventDefault();
      openTicket(cursorPrice());
    }
  });

  // ---------- tags on the chart ----------
  const layer = h('div', { class: 'ot-layer' });
  wrapEl.append(layer);
  const rows = new Map(); // key -> { row, tag, ln, html }
  const acts = new Map(); // key -> action handlers for the current frame
  let descs = new Map();
  let drag = null;

  const pnlAt = (px) => (broker.pos ? (px - broker.pos.avg) * broker.pos.dir * broker.pos.qty * broker.spec.pointValue : 0);
  // While a tag is being dragged, its money figure follows the price under the finger.
  const shown = (key, price) => (drag?.key === key ? drag.price : price);
  const clampSide = (px, wantAbove) => (wantAbove ? px > broker.last : px < broker.last);

  function collect() {
    const out = [];
    const L = broker.last;
    const p = broker.pos;
    if (p) {
      const u = broker.unrealized();
      out.push({
        key: 'pos',
        price: p.avg,
        parts: [
          { t: money(u), c: u >= 0 ? 'up' : 'dn' },
          { t: p.qty, c: p.dir > 0 ? 'buy' : 'sell' },
        ],
        close: () => (broker.flatten(), apply()),
        adds: [
          p.sl == null && { act: 'addSl', t: 'SL', run: () => (broker.setBracket(roundTick(p.avg - p.dir * DEFAULT_SL_PTS)), apply()) },
          p.tp == null && { act: 'addTp', t: 'TP', run: () => (broker.setBracket(undefined, roundTick(p.avg + p.dir * DEFAULT_TP_PTS)), apply()) },
        ],
      });
      if (p.sl != null) {
        out.push({
          key: 'sl',
          price: p.sl,
          parts: [{ t: 'SL', c: 'sl' }, { t: money(pnlAt(shown('sl', p.sl))), c: pnlAt(shown('sl', p.sl)) >= 0 ? 'up' : 'dn' }, { t: p.qty, c: 'sl' }],
          close: () => (broker.setBracket(null), apply()),
          drag: (px) => {
            if (!clampSide(px, p.dir < 0)) return toast('Stop loss must be on the losing side of the last price');
            broker.setBracket(px);
          },
        });
      }
      if (p.tp != null) {
        out.push({
          key: 'tp',
          price: p.tp,
          parts: [{ t: 'TP', c: 'tp' }, { t: money(pnlAt(shown('tp', p.tp))), c: pnlAt(shown('tp', p.tp)) >= 0 ? 'up' : 'dn' }, { t: p.qty, c: 'tp' }],
          close: () => (broker.setBracket(undefined, null), apply()),
          drag: (px) => {
            if (!clampSide(px, p.dir > 0)) return toast('Take profit must be on the winning side of the last price');
            broker.setBracket(undefined, px);
          },
        });
      }
    }
    for (const o of broker.orders) {
      const d = dirOf(o.side);
      const pv = broker.spec.pointValue;
      out.push({
        key: `o${o.id}`,
        price: o.price,
        parts: [
          { t: o.side === 'buy' ? 'Buy' : 'Sell', c: o.side },
          { t: o.qty, c: o.side },
          { t: o.type, c: 'type' },
        ],
        close: () => (broker.cancel(o.id), apply()),
        drag: (px) => {
          const err = check(o.side, o.type, px);
          if (err) return toast(err);
          o.price = px;
        },
      });
      if (o.tpPts) {
        out.push({
          key: `o${o.id}tp`,
          price: o.price + d * o.tpPts,
          parts: [{ t: 'TP', c: 'tp' }, { t: money(o.tpPts * o.qty * pv), c: 'up' }, { t: o.qty, c: 'tp' }],
          close: () => ((o.tpPts = 0), apply()),
          drag: (px) => {
            const pts = (px - o.price) * d;
            if (pts <= 0) return toast('Take profit must be beyond the entry price');
            o.tpPts = pts;
          },
        });
      }
      if (o.slPts) {
        out.push({
          key: `o${o.id}sl`,
          price: o.price - d * o.slPts,
          parts: [{ t: 'SL', c: 'sl' }, { t: money(-o.slPts * o.qty * pv), c: 'dn' }, { t: o.qty, c: 'sl' }],
          close: () => ((o.slPts = 0), apply()),
          drag: (px) => {
            const pts = (o.price - px) * d;
            if (pts <= 0) return toast('Stop loss must be beyond the entry price');
            o.slPts = pts;
          },
        });
      }
    }
    if (T.open && L != null) {
      const q = T.qty;
      const pv = broker.spec.pointValue;
      const d = dirOf(T.side);
      if (T.type !== 'market') {
        out.push({
          key: 'd-entry',
          draft: true,
          price: T.price,
          parts: [{ t: T.side === 'buy' ? 'Buy' : 'Sell', c: T.side }, { t: q, c: T.side }, { t: T.type, c: 'type' }],
          drag: (px) => setT({ price: px }),
        });
      }
      if (T.tpOn) {
        out.push({
          key: 'd-tp',
          draft: true,
          price: tpPrice(),
          parts: [{ t: 'TP', c: 'tp' }, { t: money(T.tpPts * q * pv), c: 'up' }, { t: q, c: 'tp' }],
          drag: (px) => ((pts) => (pts > 0 ? setT({ tpPts: pts }) : toast('Take profit must be beyond the entry price')))((px - entryPx()) * d),
        });
      }
      if (T.slOn) {
        out.push({
          key: 'd-sl',
          draft: true,
          price: slPrice(),
          parts: [{ t: 'SL', c: 'sl' }, { t: money(-T.slPts * q * pv), c: 'dn' }, { t: q, c: 'sl' }],
          drag: (px) => ((pts) => (pts > 0 ? setT({ slPts: pts }) : toast('Stop loss must be beyond the entry price')))((entryPx() - px) * d),
        });
      }
    }
    return out;
  }

  function frame() {
    requestAnimationFrame(frame);
    if (!wrapEl.offsetParent) return;
    const axisW = chart.getSize(PANE, 'yAxis')?.width ?? 70;
    const paneH = chart.getSize(PANE, 'main')?.height ?? chartEl.clientHeight;
    layer.style.setProperty('--axis', `${axisW}px`);
    descs = new Map();
    acts.clear();
    if (broker.last != null) for (const d of collect()) descs.set(d.key, d);
    for (const [key, r] of rows) {
      if (!descs.has(key)) {
        r.row.remove();
        rows.delete(key);
      }
    }
    for (const [key, d] of descs) {
      let r = rows.get(key);
      if (!r) {
        r = { row: h('div', { class: 'ot-row', 'data-key': key }), html: '' };
        r.ln = h('div', { class: 'ot-ln' });
        r.tag = h('div', { class: 'ot-tag' });
        r.row.append(r.ln, r.tag);
        layer.append(r.row);
        rows.set(key, r);
      }
      const price = drag?.key === key ? drag.price : d.price;
      const y = priceToY(price);
      const hide = y == null || Number.isNaN(y) || y < 0 || y > paneH;
      r.row.style.display = hide ? 'none' : '';
      if (hide) continue;
      r.row.style.transform = `translateY(${Math.round(y)}px)`;
      r.row.className = `ot-row${d.draft ? ' draft' : ''}${d.drag ? ' draggable' : ''}${drag?.key === key ? ` dragging ${d.parts[0].c}` : ''}`;
      const adds = (d.adds || []).filter(Boolean);
      const html =
        d.parts.map((x) => `<span class="op ${x.c}">${x.t}</span>`).join('') +
        adds.map((a) => `<button class="oa" data-act="${a.act}">${a.t}</button>`).join('') +
        (d.close ? '<button class="ox" data-act="close">×</button>' : '');
      if (html !== r.html) {
        r.tag.innerHTML = html;
        r.html = html;
      }
      acts.set(key, { close: d.close, ...Object.fromEntries(adds.map((a) => [a.act, a.run])) });
    }
  }
  requestAnimationFrame(frame);

  layer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    acts.get(b.closest('.ot-row').dataset.key)?.[b.dataset.act]?.();
  });
  function moveLine(key, price) {
    const id = `t-${key}`; // t-sl, t-tp, t-o<order id> (drawn by syncOverlays)
    const line = chart.getOverlayById(id);
    if (line) chart.overrideOverlay({ id, points: [{ ...line.points[0], value: price }] });
  }

  layer.addEventListener('pointerdown', (e) => {
    const tag = e.target.closest('.ot-tag');
    if (!tag || e.target.closest('[data-act]')) return;
    const key = tag.parentElement.dataset.key;
    const d = descs.get(key);
    if (!d?.drag) return;
    e.preventDefault();
    drag = { key, price: d.price, moved: false };
    const move = (ev) => {
      const v = yToPrice(ev.clientY - chartEl.getBoundingClientRect().top);
      if (v == null) return;
      drag.price = roundTick(v);
      drag.moved = true;
      moveLine(key, drag.price);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      const done = drag;
      drag = null;
      if (done.moved) {
        descs.get(key)?.drag(done.price);
        apply();
        syncTicket();
      }
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });

  return { refresh, syncTicket, placeOrder, openTicket };
}
