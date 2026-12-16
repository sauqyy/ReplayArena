// Keeps each user's progress on the server. The app goes on reading and writing localStorage as before;
// this copies the account's data into it at sign-in, and sends every change back.
//
// Journal screenshots live in IndexedDB and stay on the device they were taken on.
import { cloudChanged, cloudFlush, disconnect } from './cloud.js';

const OWNER = 'nqx-owner'; // whose data is in this browser's storage right now
const FIRST = 'nqx-first'; // the first account used on this browser: it keeps the original screenshot databases
const DIRTY = 'nqx-dirty'; // keys changed here and not yet saved on the server
const SKIP = ['nq-replay-pos-', 'nq-replay-tools', 'nq-replay-panel']; // where panels sit: per device

export const synced = (k) => k.startsWith('nq-replay') && !SKIP.some((p) => k.startsWith(p));
const set = Storage.prototype.setItem;
const del = Storage.prototype.removeItem;
const get = (k) => localStorage.getItem(k);

let user = '';
let dirty = new Set();
let timer = null;
let sending = null;

export function dbSuffix() {
  const who = get(OWNER);
  const first = get(FIRST);
  return who && first && who !== first ? `@${who}` : '';
}

const localKeys = () => Object.keys(localStorage).filter(synced);
const saveDirty = () => set.call(localStorage, DIRTY, JSON.stringify([...dirty]));

function changed(k) {
  cloudChanged(k);
  dirty.add(k);
  saveDirty();
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}

// Sends what changed. Returns true when nothing is left to send.
export async function flush() {
  if (sending) await sending;
  if (!dirty.size) return true;
  const items = Object.fromEntries([...dirty].map((k) => [k, get(k)]));
  const body = JSON.stringify({ name: user, items });
  sending = (async () => {
    try {
      // keepalive lets a save finish while the page is closing, but browsers only allow it for small ones
      const r = await fetch('/api/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 });
      if (r.status === 401 || r.status === 409) return location.reload(); // signed out, or someone else signed in
      if (!r.ok) return;
      for (const [k, v] of Object.entries(items)) if (get(k) === v) dirty.delete(k);
      saveDirty();
    } catch {
      /* offline: kept in DIRTY and tried again */
    }
  })();
  await sending;
  sending = null;
  return !dirty.size;
}

// Puts the signed-in account's progress into this browser, then starts sending changes.
export async function prepare(name) {
  user = name;
  const r = await fetch('/api/progress');
  if (!r.ok) throw new Error('Could not load your progress');
  const remote = (await r.json()).items;
  const owner = get(OWNER);
  const pending = new Set(JSON.parse(get(DIRTY) || '[]'));
  // never throw progress away: what is about to be replaced and isn't on a server is set aside
  const stash = (who) => set.call(localStorage, `nqx-stash:${who}`, JSON.stringify(Object.fromEntries(localKeys().map((k) => [k, get(k)]))));

  if (owner === name) {
    dirty = pending; // unsent changes made here win over the server's copy
    // what the server has that this window doesn't was played on the owner's phone: it has to reach the cloud too
    const fromPhone = [...new Set([...Object.keys(remote), ...localKeys()])].filter((k) => !pending.has(k) && (remote[k] ?? null) !== get(k));
    const account = JSON.parse(get(`nqx-cloud:${name}`) || 'null');
    if (account && fromPhone.length) {
      account.dirty = [...new Set([...(account.dirty ?? []), ...fromPhone])];
      set.call(localStorage, `nqx-cloud:${name}`, JSON.stringify(account));
    }
  } else if (owner) {
    if (pending.size) stash(owner);
    localKeys().forEach((k) => del.call(localStorage, k));
  } else if (Object.keys(remote).length) {
    stash('before-sign-in');
    localKeys().forEach((k) => del.call(localStorage, k));
  } else {
    dirty = new Set(localKeys()); // first sign-in of a new account: the progress already on this device becomes theirs
  }

  // the changes another user left unsent come back to them
  const kept = get(`nqx-stash:${name}`);
  let restored = null;
  if (owner && owner !== name && kept) restored = JSON.parse(kept);

  for (const k of localKeys()) if (!(k in remote) && !dirty.has(k)) del.call(localStorage, k); // deleted on another device
  for (const [k, v] of Object.entries(remote)) if (!dirty.has(k)) set.call(localStorage, k, v);
  if (restored) {
    for (const [k, v] of Object.entries(restored)) {
      set.call(localStorage, k, v);
      dirty.add(k);
    }
    del.call(localStorage, `nqx-stash:${name}`);
  }
  set.call(localStorage, OWNER, name);
  if (!get(FIRST)) set.call(localStorage, FIRST, name);
  saveDirty();

  Storage.prototype.setItem = function (k, v) {
    const before = this === localStorage && synced(k) ? get(k) : undefined;
    set.call(this, k, v);
    if (before !== undefined && before !== String(v)) changed(k);
  };
  Storage.prototype.removeItem = function (k) {
    del.call(this, k);
    if (this === localStorage && synced(k)) changed(k);
  };
  addEventListener('pagehide', () => void flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flush());
  setInterval(flush, 15000);
  await flush();
}

export async function logout() {
  await cloudFlush();
  if (!(await flush()) && !confirm('Some progress is not saved to your account yet (no connection?). Log out anyway?')) return;
  disconnect();
  await fetch('/api/logout', { method: 'POST' });
  location.reload();
}
