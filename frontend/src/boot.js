// Sign in first, load that account's progress, and only then start the app (which reads it as it loads).
import './style.css';
import './login.css';
import { showChoice, showCloudLogin, showGuest, showLogin, showMessage } from './login.js';
import { logout, prepare } from './sync.js';
import { loadProfile } from './profile.js';
import { cloudStart, finish, signedIn } from './cloud.js';

const DEAD_LINK = 'This phone link no longer works. On your computer, choose “Play on your phone” to get a new one.';

// the loading screen from index.html
const loading = (percent) => window.__load?.to(percent);
const loaded = () => window.__load?.done();

async function boot() {
  loading(35);
  // the owner's phone signs in with the secret in its link, which then leaves the address bar
  const secret = new URLSearchParams(location.search).get('phone');
  if (secret) {
    const signed = await fetch('/api/phone-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: secret }) });
    history.replaceState(null, '', location.pathname);
    if (!signed.ok) return say(DEAD_LINK);
  }
  const r = await fetch('/api/me');
  if (!r.ok && r.status !== 401) throw new Error('server error');
  loading(50);
  const config = await fetch('/api/config').then((res) => res.json()).catch(() => ({}));
  const query = new URLSearchParams(location.search);
  let user = r.ok ? await r.json() : null;
  if (user?.phone) return startPhone(user.name);
  // from the internet without an invite, only a phone link gets in
  if (config.guest && !user && !query.has('lobby') && !query.get('race')) return say(DEAD_LINK);
  // a guest who follows an invite to another lobby joins it afresh
  if (config.guest && user && query.get('key') && query.get('lobby')?.toUpperCase() !== user.guest) user = null;
  if (!user || user.old || (!config.guest && config.app && (!user.cloud || !signedIn(user.name)))) loaded(); // a sign-in screen is next
  if (config.guest) user ??= await showGuest();
  else if (config.app) {
    // the app's accounts are cloud accounts; an older account of this computer is moved to one
    user ??= await showCloudLogin();
    if (user.old) user = await showLogin({ old: true });
    if (!user.cloud || !signedIn(user.name)) user = await showCloudLogin(user);
  } else user ??= await showLogin();
  loading(60);
  await prepare(user.name);
  loading(70);
  window.__account = { name: user.name, logout };
  window.__desktop = Boolean(config.app); // the app's own window: it can update itself
  if (!user.guest) {
    // brings in changes made on another computer
    if ((await cloudStart(user.name)) === 'choose') {
      loaded();
      await finish(await showChoice());
      return location.reload();
    }
    await loadProfile();
  }
  document.body.classList.remove('signing-in');
  // guests only have their lobby and its races, not the backtester
  if (user.guest && !query.has('lobby') && !query.get('race')) return location.replace(`?lobby=${user.guest}`);
  if (query.has('lobby')) {
    if (user.guest) {
      await (await import('./race/lobby.js')).openLobby(query.get('lobby'));
      return loaded();
    }
    window.__matches = { code: query.get('lobby') }; // opens the dashboard on its Matches tab
  }
  if (query.get('race') && !(await joinRace(query.get('race'), user.name))) return;
  loading(90);
  await import('./main.js'); // main.js ends the loading screen once there is something to see
}

// The owner on their phone: the backtester with the computer's save. The computer does the cloud syncing.
async function startPhone(name) {
  loading(65);
  await prepare(name);
  window.__account = { name, logout };
  window.__phone = true;
  await loadProfile();
  document.body.classList.remove('signing-in');
  loading(90);
  await import('./main.js');
}

// A race runs on the normal chart. window.__race tells the app which rules to play by.
async function joinRace(code, name) {
  const r = await fetch(`/api/lobby/${encodeURIComponent(code)}`);
  const view = r.ok ? await r.json() : null;
  const me = view?.players.find((p) => p.name === name);
  if (!view || !['countdown', 'running'].includes(view.status) || me.final) {
    location.replace(`?lobby=${encodeURIComponent(code)}`);
    return false;
  }
  window.__race = { code: view.code, round: view.round, me: name, settings: view.settings, start_ts: view.start_ts };
  return true;
}

document.body.classList.add('signing-in');
function say(text) {
  loaded();
  return showMessage(text);
}

boot().catch(() => say('Can’t reach the server. Check that it is running, then reload this page.'));
