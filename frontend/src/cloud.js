// Accounts are Supabase accounts. Their progress and profile are mirrored there; the computer's own save stays
// the working copy, so a signed-in app keeps working offline and another computer can pick the progress up.
// The publishable key is meant to be public: row level security (supabase/schema.sql) protects the data.
import { synced } from './sync.js';

const URL_ = import.meta.env.VITE_SUPABASE_URL || 'https://rvvvfohytsbyxspqbkaq.supabase.co';
const KEY = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_9Cuxt7mnY4SRfoHp36xazA_3Bb859Fv';

let user = ''; // the account on this computer
let session = null; // { email, uid, access, refresh, expires, dirty: [keys not yet uploaded] }
let applying = false; // true while the cloud's copy is being written here
let timer = null;
let sending = null;
let problem = '';

const slot = () => `nqx-cloud:${user}`;
const store = () => (session ? localStorage.setItem(slot(), JSON.stringify(session)) : localStorage.removeItem(slot()));
const localKeys = () => Object.keys(localStorage).filter(synced);

export const cloudState = () => ({ email: session?.email ?? null, waiting: session?.dirty.length ?? 0, problem });

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  let r;
  try {
    r = await fetch(`${URL_}${path}`, {
      method,
      signal: AbortSignal.timeout(8000),
      headers: { apikey: KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach the cloud. Check your connection.');
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const error = new Error(data?.msg || data?.error_description || data?.message || `The cloud answered ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return data;
}

function keep(data, email) {
  session = { email, uid: data.user.id, access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000, dirty: session?.dirty ?? [] };
  store();
}

async function token() {
  if (session.expires - Date.now() > 60000) return session.access;
  try {
    keep(await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh } }), session.email);
  } catch (error) {
    if (error.status === 400 || error.status === 401) throw new Error('Your cloud sign-in ran out. Log out, then log in again.');
    throw error;
  }
  return session.access;
}

const rest = async (path, options = {}) => request(`/rest/v1/${path}`, { ...options, token: await token() });
const upsert = (table, conflict, rows) => rest(`${table}?on_conflict=${conflict}`, { method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
const remove = (key) => rest(`progress?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
const download = async () => Object.fromEntries((await rest('progress?select=key,value')).map((row) => [row.key, row.value]));

// Called for every change to the progress on this computer.
export function cloudChanged(key) {
  if (!session || applying) return;
  if (!session.dirty.includes(key)) session.dirty.push(key);
  store();
  clearTimeout(timer);
  timer = setTimeout(cloudFlush, 2000);
}

export async function cloudFlush() {
  if (sending) await sending;
  if (!session?.dirty.length) return;
  sending = (async () => {
    try {
      const sent = session.dirty.map((key) => [key, localStorage.getItem(key)]);
      const rows = sent.filter(([, v]) => v !== null).map(([key, value]) => ({ user_id: session.uid, key, value, updated_at: new Date().toISOString() }));
      if (rows.length) await upsert('progress', 'user_id,key', rows);
      for (const [key, value] of sent) if (value === null) await remove(key);
      session.dirty = session.dirty.filter((key) => !sent.some(([k, v]) => k === key && localStorage.getItem(k) === v));
      problem = '';
      store();
    } catch (error) {
      problem = error.message; // stays in dirty and is tried again
    }
  })();
  await sending;
  sending = null;
}

// Replaces this computer's progress with the cloud's. What gets replaced is set aside first.
function apply(remote) {
  const mine = Object.fromEntries(localKeys().map((k) => [k, localStorage.getItem(k)]));
  const differs = Object.keys({ ...mine, ...remote }).some((k) => mine[k] !== remote[k] && !session.dirty.includes(k));
  if (!differs) return;
  localStorage.setItem(`nqx-stash:before-cloud-${user}`, JSON.stringify(mine));
  applying = true;
  for (const k of Object.keys(mine)) if (!(k in remote) && !session.dirty.includes(k)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(remote)) if (!session.dirty.includes(k) && synced(k)) localStorage.setItem(k, v);
  applying = false;
}

const blobUrl = (blob) => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });

/** Uploads this computer's name and picture. */
export async function pushProfile() {
  if (!session) return;
  const mine = await (await fetch('/api/profile')).json();
  const picture = mine.picture ? await blobUrl(await (await fetch(mine.picture)).blob()) : null;
  await upsert('profiles', 'id', [{ id: session.uid, display: mine.display, picture, updated_at: new Date().toISOString() }]);
}

async function pullProfile() {
  const [theirs] = await rest('profiles?select=display,picture');
  if (!theirs) return pushProfile();
  const mine = await (await fetch('/api/profile')).json();
  await fetch('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ display: theirs.display || mine.display || user, picture: theirs.picture ?? '' }) });
}

// At start-up, before the app reads its progress: unsent changes made here win, otherwise the cloud does.
export async function cloudStart(name) {
  user = name;
  session = JSON.parse(localStorage.getItem(slot()) || 'null');
  if (!session?.refresh) return;
  try {
    const remote = await download();
    // the first time, if both hold progress, the player says which one stays
    if (session.first && Object.keys(remote).length && localKeys().length) return 'choose';
    delete session.first;
    store();
    if (Object.keys(remote).length) apply(remote);
    else localKeys().forEach(cloudChanged); // an empty cloud never wipes this computer
    await pullProfile();
    problem = '';
    await cloudFlush();
  } catch (error) {
    problem = error.message;
  }
  setInterval(cloudFlush, 20000);
}

/** Signs in, or creates the account. Resolves to null when the address has to be confirmed first. */
export async function authenticate(email, password, create, name) {
  const data = await request(create ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password, ...(create ? { data: { name } } : {}) } });
  return data.access_token ? data : null;
}

export const signedIn = (name) => Boolean(JSON.parse(localStorage.getItem(`nqx-cloud:${name}`) || 'null')?.refresh);

/** Remembers the sign-in for the account on this computer that it belongs to. */
export function adopt(name, data) {
  user = name;
  const before = JSON.parse(localStorage.getItem(slot()) || 'null');
  session = before?.uid === data.user.id ? before : null; // what was not uploaded yet still goes up
  const first = !session || session.first;
  keep(data, data.user.email);
  session.first = first; // the next start has to bring the two copies together
  store();
}

/** Which copy wins when connecting: 'cloud' or 'here'. */
export async function finish(winner) {
  const remote = await download();
  delete session.first;
  if (winner === 'cloud') {
    session.dirty = [];
    apply(remote);
    await pullProfile();
  } else {
    for (const key of Object.keys(remote)) if (localStorage.getItem(key) === null) await remove(key);
    session.dirty = localKeys();
    await cloudFlush();
    if (problem) throw new Error(problem);
    await pushProfile();
  }
  store();
}

/** Forgets the sign-in on log-out, but not what still has to be uploaded. */
export function disconnect() {
  clearTimeout(timer);
  if (session) session = { email: session.email, uid: session.uid, dirty: session.dirty };
  store();
  session = null;
  problem = '';
}

// Lobby codes (supabase/lobby-codes.sql): the host notes where a code leads, so a friend can join with it.
export const publishLobby = (code, link) => (session ? rest('rpc/publish_lobby', { method: 'POST', body: { p_code: code, p_link: link } }) : Promise.reject(new Error('not signed in')));
export const findLobby = async (code) => (session ? rest('rpc/find_lobby', { method: 'POST', body: { p_code: code } }) : null);
