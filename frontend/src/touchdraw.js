// Phones: placing a shape with a finger. Picking a tool shows a crosshair in the middle of the chart; drag
// anywhere to move it (like a trackpad, so the finger never covers the point), then press "Set point".
// The points are fed to the chart as ordinary mouse clicks, so every tool behaves as it does on desktop.
import './touchdraw.css';
import * as D from './drawings.js';

export const isTouchLayout = () => matchMedia('(pointer: coarse), (max-width: 900px)').matches;

export function initTouchDraw(chart, wrapEl) {
  const layer = document.createElement('div');
  layer.className = 'td-layer hidden';
  layer.innerHTML = `<div class="td-cross"><i></i></div>
    <div class="td-bar"><button type="button" class="td-cancel">Cancel</button>
    <button type="button" class="td-set">Set point</button></div>`;
  wrapEl.append(layer);
  const cross = layer.querySelector('.td-cross');
  const setBtn = layer.querySelector('.td-set');
  let pos = { x: 0, y: 0 }; // inside the price pane
  let count = 0;

  const pane = () => chart.getDom('candle_pane', 'main');
  const size = () => pane().getBoundingClientRect();

  // Send a mouse event to the chart at the crosshair.
  const mouse = (type) => {
    const r = size();
    const target = pane().querySelector('canvas:last-of-type') ?? pane();
    target.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window, button: 0, buttons: type === 'mousedown' ? 1 : 0,
      clientX: r.left + pos.x, clientY: r.top + pos.y,
    }));
  };
  const move = (x, y) => {
    const r = size();
    pos = { x: Math.max(0, Math.min(r.width - 1, x)), y: Math.max(0, Math.min(r.height - 1, y)) };
    cross.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    mouse('mousemove'); // live preview of the shape, plus the chart's own price / time labels
  };

  function show() {
    const r = size();
    const w = wrapEl.getBoundingClientRect();
    Object.assign(layer.style, { left: `${r.left - w.left}px`, top: `${r.top - w.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    layer.classList.remove('hidden');
    count = 0;
    setBtn.textContent = 'Set point 1';
    // The chart only listens for mouse movement after a mouseenter on its root.
    chart.getDom().dispatchEvent(new MouseEvent('mouseenter', { view: window }));
    move(r.width / 2, r.height / 2);
  }
  const hide = () => {
    if (layer.classList.contains('hidden')) return;
    layer.classList.add('hidden');
    // The last "Set point" click lands on the new shape, which would select it: leave it plain until it is tapped.
    setTimeout(() => {
      D.select(null);
      chart.getChartStore().getTooltipStore().setCrosshair(); // remove the leftover crosshair lines
    }, 80);
  };

  let drag = null;
  layer.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.td-bar')) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { x: e.clientX, y: e.clientY, from: { ...pos }, moved: false };
    try { layer.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  });
  layer.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) move(drag.from.x + dx, drag.from.y + dy);
  });
  layer.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) { // a tap jumps the crosshair there
      const r = size();
      move(e.clientX - r.left, e.clientY - r.top);
    }
    drag = null;
  });
  layer.addEventListener('pointercancel', () => { drag = null; });

  setBtn.onclick = () => {
    mouse('mousemove');
    mouse('mousedown');
    mouse('mouseup');
    count += 1;
    setBtn.textContent = `Set point ${count + 1}`;
  };
  layer.querySelector('.td-cancel').onclick = () => D.cancelTool();

  D.on((type, key) => {
    if (type !== 'tool') return;
    if (key && isTouchLayout()) show();
    else hide();
  });
  // With "stay in drawing mode" the same tool restarts silently: count its points from 1 again.
  D.on((type) => {
    if (type !== 'drawend') return;
    count = -1; // the pending "count += 1" of the last Set point brings it back to 0
  });
}
