import { cloudState, connect, disconnect, finish, pushProfile } from './cloud.js';

// The signed-in player's name and picture: shown at the bottom of the sidebar and to friends in races.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let profile = null; // { display, picture } from the app; stays null where the server has no profiles

export async function loadProfile() {
  const r = await fetch('/api/profile').catch(() => null);
  profile = r?.ok ? await r.json() : null;
}

const shownName = () => profile?.display || window.__account?.name || '';
const face = (picture, name, size = '') => (picture
  ? `<img class="dx-face ${size}" src="${esc(picture)}" alt="">`
  : `<span class="dx-face ${size}" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase())}</span>`);

export function profileCard() {
  if (!window.__account) return '';
  return `<div class="dx-me">
    <button type="button" id="d-profile" title="${profile ? 'Change your name and picture' : `Signed in as ${esc(window.__account.name)}`}" ${profile ? '' : 'disabled'}>${face(profile?.picture, shownName())}<span><b>${esc(shownName())}</b>${profile ? '<small>Edit profile</small>' : ''}</span></button>
    <button type="button" id="d-logout" title="Log out" aria-label="Log out"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/></svg></button>
  </div>`;
}

export function wireProfile(el, redraw) {
  const out = el.querySelector('#d-logout');
  if (out) out.onclick = () => window.__account.logout();
  const open = el.querySelector('#d-profile');
  if (open) open.onclick = () => edit(redraw);
}

// The middle of the chosen image as a small square JPEG, so what is stored and sent to friends stays small.
async function square(file) {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 160, 160);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function edit(redraw) {
  let chosen = null; // null: keep the picture, '': remove it, otherwise the new one
  const m = document.createElement('div');
  m.className = 'dx-modal';
  m.innerHTML = `<form class="dx-dialog" role="dialog" aria-label="Your profile">
    <h3>Your profile</h3>
    <div class="dx-pic">
      <span class="dx-preview">${face(profile.picture, shownName(), 'big')}</span>
      <div><label class="dx-file">Choose picture<input type="file" accept="image/png,image/jpeg,image/webp"></label><button type="button" data-x="remove">Remove picture</button></div>
    </div>
    <label class="dx-field">Name<input name="display" maxlength="24" value="${esc(shownName())}" autocomplete="off"></label>
    <p>You still sign in as ${esc(window.__account.name)}.</p>
    <section class="dx-cloud" aria-label="Cloud sync"></section>
    <p class="plan-err" role="alert"></p>
    <div class="dx-dact"><button type="button" data-x="no">Cancel</button><button class="primary">Save</button></div>
  </form>`;
  const form = m.querySelector('form');
  const fail = (text) => { m.querySelector('.plan-err').textContent = text; };
  const preview = (picture) => { m.querySelector('.dx-preview').innerHTML = face(picture, form.display.value || window.__account.name, 'big'); };
  m.onclick = (e) => {
    if (e.target === m || e.target.dataset.x === 'no') m.remove();
    else if (e.target.dataset.x === 'remove') { chosen = ''; preview(null); }
  };
  m.onkeydown = (e) => { if (e.key === 'Escape') m.remove(); };
  form.querySelector('[type=file]').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      chosen = await square(file);
      preview(chosen);
      fail('');
    } catch {
      fail('That file is not a picture this app can read. Try a PNG or JPEG.');
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ display: form.display.value, picture: chosen }) }).catch(() => null);
    const data = await r?.json().catch(() => null);
    if (!r?.ok) return fail(data?.detail ?? 'Could not save your profile. Try again.');
    profile = data;
    await pushProfile().catch(() => {}); // offline: the next start brings the two together
    m.remove();
    redraw();
  };
  cloudPanel(m.querySelector('.dx-cloud'));
  document.getElementById('dashboard').append(m);
  form.display.focus();
}

// Sign in to the cloud copy, inside the profile dialog. The page reloads once progress has been moved.
function cloudPanel(box, message = '') {
  const { email, waiting, problem } = cloudState();
  if (email) {
    box.innerHTML = `<h4>Cloud sync</h4>
      <p>Synced as ${esc(email)}.${waiting ? ` ${waiting} change${waiting === 1 ? '' : 's'} waiting to upload.` : ''}</p>
      <p class="plan-err" role="alert">${esc(message || problem)}</p>
      <button type="button" data-c="off">Disconnect</button>`;
    box.querySelector('[data-c=off]').onclick = () => { disconnect(); cloudPanel(box); };
    return;
  }
  box.innerHTML = `<h4>Cloud sync</h4>
    <p>Keep your progress and profile on more than one computer.</p>
    <label class="dx-field">Email<input type="email" name="cloud-email" autocomplete="email"></label>
    <label class="dx-field">Cloud password<input type="password" name="cloud-password" autocomplete="current-password" minlength="8"></label>
    <p class="plan-err" role="alert">${esc(message)}</p>
    <div class="dx-cloud-act"><button type="button" data-c="in" class="primary">Sign in</button><button type="button" data-c="new">Create cloud account</button></div>`;
  const note = (text) => { box.querySelector('.plan-err').textContent = text; };
  const go = async (create) => {
    const address = box.querySelector('[type=email]').value.trim();
    const password = box.querySelector('[type=password]').value;
    if (!address.includes('@') || password.length < 8) return note('Enter your email and a password of at least 8 characters.');
    box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    note(create ? 'Creating…' : 'Signing in…');
    try {
      const result = await connect(address, password, create);
      if (result === 'done') return location.reload();
      if (result === 'choose') return choose(box);
      note('Check your email and click the confirmation link, then press Sign in.');
    } catch (error) {
      note(error.message);
    }
    box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  };
  box.querySelector('[data-c=in]').onclick = () => go(false);
  box.querySelector('[data-c=new]').onclick = () => go(true);
  box.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); go(false); } };
}

function choose(box) {
  box.onkeydown = null;
  box.innerHTML = `<h4>Which progress should stay?</h4>
    <p>Both this computer and your cloud account have progress. The one you pick replaces the other.</p>
    <p class="plan-err" role="alert"></p>
    <div class="dx-cloud-act"><button type="button" data-w="cloud" class="primary">Use the cloud's</button><button type="button" data-w="here">Use this computer's</button><button type="button" data-w="">Cancel</button></div>`;
  box.querySelectorAll('[data-w]').forEach((b) => {
    b.onclick = async () => {
      if (!b.dataset.w) { disconnect(); return cloudPanel(box); }
      try {
        await finish(b.dataset.w);
        location.reload();
      } catch (error) {
        box.querySelector('.plan-err').textContent = error.message;
      }
    };
  });
}
