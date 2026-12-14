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
  set(found ? 'Downloading update…' : 'Checking…', found ? 'The app closes and opens again when it is done' : '');
  try {
    const r = await fetch('/api/update', { method: found ? 'POST' : 'GET' });
    const data = await r.json();
    if (!r.ok) throw new Error(data.detail);
    if (found) return; // the installer is taking over
    found = Boolean(data.latest);
    set(found ? `Update to ${data.latest}` : 'Up to date', `You have version ${data.current}`);
  } catch (error) {
    set(found ? 'Update failed, try again' : 'Check failed, try again', error.message);
  }
  busy = false;
  draw();
}
