// Replaces the browser's native <select> popup with one styled menu, for every <select> in the app.
// The <select> stays the source of truth: choosing an item sets its value and fires input + change.
import './dropdown.css';

let menu = null;
let owner = null;
let active = -1;
let byTouch = false; // the open menu was opened with a finger

function items() {
  return menu ? [...menu.querySelectorAll('.dd-opt:not(.off)')] : [];
}

function highlight(i) {
  const list = items();
  if (!list.length) return;
  active = (i + list.length) % list.length;
  list.forEach((el, n) => el.classList.toggle('active', n === active));
  list[active].scrollIntoView({ block: 'nearest' });
}

function close(refocus = false) {
  if (!menu) return;
  menu.remove();
  menu = null;
  if (owner) {
    owner.classList.remove('dd-open');
    if (refocus && !byTouch) owner.focus({ preventScroll: true });
  }
  owner = null;
}

function choose(opt) {
  if (!owner || opt.disabled) return;
  const sel = owner;
  const changed = sel.value !== opt.value;
  sel.value = opt.value;
  close(true);
  if (changed) {
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function open(sel) {
  close();
  owner = sel;
  sel.classList.add('dd-open');
  const cs = getComputedStyle(sel);
  menu = document.createElement('div');
  menu.className = 'dd-menu';
  menu.setAttribute('role', 'listbox');
  menu.style.fontFamily = cs.fontFamily;
  [...sel.options].forEach((o) => {
    const el = document.createElement('div');
    el.className = `dd-opt${o.selected ? ' sel' : ''}${o.disabled ? ' off' : ''}`;
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', o.selected);
    el.innerHTML = '<span class="dd-t"></span><svg class="dd-ck" viewBox="0 0 12 12" width="12" height="12"><path d="M2.5 6.4l2.4 2.4 4.6-5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    el.querySelector('.dd-t').textContent = o.textContent;
    el.onmousedown = (e) => e.preventDefault();
    el.onclick = () => choose(o);
    el.onmousemove = () => highlight(items().indexOf(el));
    menu.append(el);
  });
  document.body.append(menu);

  // Position under the select, or above it when there is no room.
  const r = sel.getBoundingClientRect();
  const h = Math.min(menu.scrollHeight, 340);
  const below = innerHeight - r.bottom - 12;
  const up = below < h && r.top > below;
  menu.style.minWidth = `${Math.max(r.width, 120)}px`;
  menu.style.maxHeight = `${Math.max(120, Math.min(340, up ? r.top - 12 : below))}px`;
  menu.style.left = `${Math.min(r.left, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = up ? `${r.top - menu.offsetHeight - 6}px` : `${r.bottom + 6}px`;
  highlight(Math.max(0, items().findIndex((el) => el.classList.contains('sel'))));
}

// Touch (iOS especially): the native picker opens after touchend, before any mousedown, so it has to be
// cancelled here. A finger that moved was scrolling, not tapping.
let tap = null;
const selectAt = (e) => {
  const sel = e.target.closest?.('select');
  return sel && !sel.disabled && !sel.multiple && sel.size <= 1 ? sel : null;
};
document.addEventListener(
  'touchstart',
  (e) => {
    const sel = selectAt(e);
    const t = e.touches[0];
    tap = sel && e.touches.length === 1 ? { sel, x: t.clientX, y: t.clientY } : null;
  },
  { capture: true, passive: true }
);
document.addEventListener(
  'touchend',
  (e) => {
    if (!tap) return;
    const { sel, x, y } = tap;
    tap = null;
    const t = e.changedTouches[0];
    if (Math.hypot(t.clientX - x, t.clientY - y) > 10) return;
    e.preventDefault(); // no native picker, and no emulated mouse events
    if (owner === sel) return close();
    document.activeElement?.blur?.();
    byTouch = true;
    open(sel);
  },
  { capture: true, passive: false }
);

// Capture phase so this runs before the native popup opens.
document.addEventListener(
  'mousedown',
  (e) => {
    if (menu && menu.contains(e.target)) return;
    const sel = e.target.closest?.('select');
    if (sel && !sel.disabled && !sel.multiple && sel.size <= 1) {
      e.preventDefault();
      if (owner === sel) close();
      else { byTouch = false; sel.focus({ preventScroll: true }); open(sel); }
    } else {
      close();
    }
  },
  true
);

document.addEventListener(
  'keydown',
  (e) => {
    if (menu) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); highlight(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(active - 1); }
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const el = items()[active];
        if (el) choose(owner.options[[...menu.children].indexOf(el)]);
      } else if (e.key === 'Tab') close();
      return;
    }
    const sel = e.target;
    if (sel?.tagName === 'SELECT' && !sel.multiple && [' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      open(sel);
    }
  },
  true
);

addEventListener('resize', () => close());
addEventListener('blur', () => close());
document.addEventListener('scroll', (e) => { if (menu && !menu.contains(e.target)) close(); }, true);
