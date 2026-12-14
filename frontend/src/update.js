// The desktop app's update button. The dashboard redraws often, so what it says is kept here.
let label = 'Check for updates';
let title = '';
let found = false;
let busy = false;

export const updateButton = () => (window.__desktop ? '<button type="button" id="d-update" class="dx-update"></button>' : '');

export function wireUpdate(el) {
  const button = el.querySelector('#d-update');
  if (!button) return;
  button.onclick = press;
  draw();
}

function draw() {
  const button = document.getElementById('d-update');
  if (!button) return;
  button.textContent = label;
  button.title = title;
  button.disabled = busy;
}

function set(next, about = '') {
  label = next;
  title = about;
  draw();
}

async function press() {
  busy = true;
  set(found ? 'Updating…' : 'Checking…');
  const panel = found ? progressPanel() : null;
  try {
    const r = await fetch('/api/update', { method: found ? 'POST' : 'GET' });
    const data = await r.json();
    if (!r.ok) throw new Error(data.detail);
    if (found) return; // the installer is taking over
    found = Boolean(data.latest);
    set(found ? `Update to ${data.latest}` : 'Up to date', `You have version ${data.current}`);
  } catch (error) {
    panel?.close();
    set(found ? 'Update failed, try again' : 'Check failed, try again', error.message);
  }
  busy = false;
  draw();
}

// Covers the app while the update downloads, so nothing is in progress when it closes.
function progressPanel() {
  const panel = document.createElement('div');
  panel.id = 'updating';
  panel.innerHTML = `
    <div role="dialog" aria-modal="true" aria-labelledby="up-title">
      <img src="/mark.svg" alt="">
      <h2 id="up-title">Downloading the update</h2>
      <progress max="1" aria-labelledby="up-title"></progress>
      <p aria-live="polite">Starting…</p>
    </div>`;
  document.body.append(panel);
  const bar = panel.querySelector('progress');
  const note = panel.querySelector('p');
  const mb = (n) => (n / 1048576).toFixed(1);
  const timer = setInterval(async () => {
    const at = await fetch('/api/update/progress').then((r) => r.json()).catch(() => null);
    if (!at) return;
    if (at.installing) {
      clearInterval(timer);
      bar.removeAttribute('value'); // the installer does not say how far it is
      panel.querySelector('h2').textContent = 'Installing';
      note.textContent = 'ReplayArena closes now and opens again by itself.';
    } else if (at.total) {
      bar.value = at.done / at.total;
      note.textContent = `${Math.floor((at.done / at.total) * 100)}%, ${mb(at.done)} of ${mb(at.total)} MB`;
    } else if (at.done) note.textContent = `${mb(at.done)} MB`;
  }, 200);
  return { close: () => { clearInterval(timer); panel.remove(); } };
}
