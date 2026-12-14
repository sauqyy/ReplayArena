// Sign in first, load that account's progress, and only then start the app (which reads it as it loads).
import './style.css';
import './login.css';
import { showChoice, showCloudLogin, showGuest, showLogin, showMessage } from './login.js';
import { logout, prepare } from './sync.js';
import { loadProfile } from './profile.js';
import { cloudStart, finish, signedIn } from './cloud.js';

async function boot() {
  const r = await fetch('/api/me');
  if (!r.ok && r.status !== 401) throw new Error('server error');
  const config = await fetch('/api/config').then((res) => res.json()).catch(() => ({}));
  const query = new URLSearchParams(location.search);
  let user = r.ok ? await r.json() : null;
  // a guest who follows an invite to another lobby joins it afresh
  if (config.guest && user && query.get('key') && query.get('lobby')?.toUpperCase() !== user.guest) user = null;
  if (config.guest) user ??= await showGuest();
  else if (config.app) {
    // the app's accounts are cloud accounts; an older account of this computer is moved to one
    user ??= await showCloudLogin();
    if (user.old) user = await showLogin({ old: true });
    if (!user.cloud || !signedIn(user.name)) user = await showCloudLogin(user);
  } else user ??= await showLogin();
  await prepare(user.name);
  window.__account = { name: user.name, logout };
  window.__desktop = Boolean(config.app); // the app's own window: it can update itself
  if (!user.guest) {
    // brings in changes made on another computer
    if ((await cloudStart(user.name)) === 'choose') {
      await finish(await showChoice());
      return location.reload();
    }
    await loadProfile();
  }
  document.body.classList.remove('signing-in');
  // guests only have their lobby and its races, not the backtester
  if (user.guest && !query.has('lobby') && !query.get('race')) return location.replace(`?lobby=${user.guest}`);
  if (query.has('lobby')) {
    if (user.guest) return (await import('./race/lobby.js')).openLobby(query.get('lobby'));
    window.__matches = { code: query.get('lobby') }; // opens the dashboard on its Matches tab
  }
  if (query.get('race') && !(await joinRace(query.get('race'), user.name))) return;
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
boot().catch(() => showMessage('Can’t reach the server. Check that it is running, then reload this page.'));
