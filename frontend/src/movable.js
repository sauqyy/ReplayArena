// Lets a floating panel be dragged anywhere inside its parent by a grip (mouse or finger).
// The position is remembered; double-click / double-tap the grip to put it back where it started.
import './movable.css';

const GRIP = '<svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor"><circle cx="3" cy="3" r="1.3"/><circle cx="7" cy="3" r="1.3"/><circle cx="3" cy="8" r="1.3"/><circle cx="7" cy="8" r="1.3"/><circle cx="3" cy="13" r="1.3"/><circle cx="7" cy="13" r="1.3"/></svg>';

export function makeMovable(el, key) {
  const parent = el.parentElement;
  const grip = document.createElement('span');
  grip.className = 'move-grip';
  grip.title = 'Drag to move. Double-click to reset.';
  grip.innerHTML = GRIP;
  el.prepend(grip);

  let pos = null; // { x, y } as dragged by the user; null = default place from CSS
  try { pos = JSON.parse(localStorage.getItem(key)); } catch { /* ignore */ }

  // Put the panel at `pos`, kept inside the parent (which may have shrunk since).
  const place = () => {
    if (!parent.clientWidth) return; // not laid out yet
    if (!pos) {
      el.style.left = el.style.top = el.style.right = el.style.transform = el.style.maxWidth = '';
      return;
    }
    el.style.transform = 'none';
    el.style.right = 'auto';
    el.style.maxWidth = `${parent.clientWidth}px`;
    el.style.left = '0px'; // measure at the left edge so the width is not squeezed by the right edge
    el.style.left = `${Math.max(0, Math.min(pos.x, parent.clientWidth - el.offsetWidth))}px`;
    el.style.top = `${Math.max(0, Math.min(pos.y, parent.clientHeight - el.offsetHeight))}px`;
  };
  const save = () => {
    try {
      if (pos) localStorage.setItem(key, JSON.stringify(pos));
      else localStorage.removeItem(key);
    } catch { /* ignore */ }
  };

  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const p = parent.getBoundingClientRect();
      pos = { x: ev.clientX - dx - p.left, y: ev.clientY - dy - p.top };
      place();
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (pos) {
        pos = { x: el.offsetLeft, y: el.offsetTop };
        save();
      }
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => {
    pos = null;
    place();
    save();
  });

  new ResizeObserver(place).observe(parent);
  place();
}
