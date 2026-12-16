import { cloudState, pushProfile } from './cloud.js';

// The signed-in player's name and picture: shown at the top of the sidebar and to friends in races.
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

export function profileCard(line, update) {
  if (!window.__account) return '';
  return `<div class="dx-who">
    <button type="button" class="dx-player" data-pop="who" aria-expanded="false">${face(profile?.picture, shownName())}<span><b>${esc(shownName())}</b><small>${line}</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 9 4-4 4 4M8 15l4 4 4-4"/></svg></button>
    <div class="dx-pop" id="pop-who" hidden>
      <button type="button" id="d-profile" ${profile && !window.__phone ? '' : 'disabled'}>Edit profile</button>
      ${window.__desktop ? '<button type="button" id="d-phone">Play on your phone</button>' : ''}
      ${update}
      <button type="button" id="d-logout">Log out</button>
    </div>
  </div>`;
}

export function wireProfile(el, redraw) {
  const out = el.querySelector('#d-logout');
  if (out) out.onclick = () => window.__account.logout();
  const phone = el.querySelector('#d-phone');
  if (phone) phone.onclick = () => import('./phone.js').then((m) => m.openPhone());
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

// Which account this is, and whether everything has reached it.
function syncNote() {
  const { email, waiting, problem } = cloudState();
  if (!email) return `<p>You sign in as ${esc(window.__account.name)}.</p>`;
  return `<p>Signed in as ${esc(email)}.${waiting ? ` ${waiting} change${waiting === 1 ? '' : 's'} waiting to upload.` : ''}</p>${problem ? `<p class="plan-err" role="alert">${esc(problem)}</p>` : ''}`;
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
    ${syncNote()}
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
  document.getElementById('dashboard').append(m);
  form.display.focus();
}
