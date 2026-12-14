// The sign-in page: log in, or create an account.
import { adopt, authenticate } from './cloud.js';

// Decorative candles, the same on every visit (a seeded walk that drifts upward).
function candles() {
  let seed = 11;
  const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let price = 320;
  let out = '';
  for (let i = 0; i < 46; i++) {
    const open = price;
    const close = Math.max(70, Math.min(350, open + (rand() - 0.6) * 58));
    const high = Math.min(open, close) - rand() * 20;
    const low = Math.max(open, close) + rand() * 20;
    const x = 8 + i * 16;
    out += `<g class="${close < open ? 'up' : 'down'}" style="--i:${i}"><path d="M${x + 4} ${high.toFixed(1)}V${low.toFixed(1)}"/><rect x="${x}" y="${Math.min(open, close).toFixed(1)}" width="8" height="${Math.max(2, Math.abs(close - open)).toFixed(1)}" rx="1"/></g>`;
    price = close;
  }
  return `<svg class="login-candles" viewBox="0 0 740 400" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">${out}</svg>`;
}

const MARK = '<img src="/mark.svg" width="36" alt="">';

function screen(panel) {
  let el = document.getElementById('login');
  if (!el) {
    el = document.createElement('div');
    el.id = 'login';
    document.body.append(el);
  }
  el.innerHTML = `
    <section class="login-art">
      <div class="login-brand">${MARK}<span>ReplayArena</span></div>
      <div class="login-hero">
        <h1>Replay the market. <span>Trade it again.</span></h1>
        <p>Bar-by-bar backtesting for NQ and MNQ, from 2020 onward.</p>
      </div>
      ${candles()}
    </section>
    <section class="login-side">${panel}</section>`;
  return el;
}

export function showMessage(text, title = 'Offline') {
  const el = screen('<div class="login-form"><h2></h2><p class="login-sub"></p></div>');
  el.querySelector('h2').textContent = title;
  el.querySelector('.login-sub').textContent = text;
}

// A friend who followed an invite link only picks a nickname. Resolves with { name, guest }.
export function showGuest() {
  const query = new URLSearchParams(location.search);
  const code = query.get('lobby');
  const key = query.get('key');
  if (!code || !key) {
    showMessage('Open the invite link your friend sent you. If it no longer works, ask them for a new one.', 'Invite needed');
    return new Promise(() => {});
  }
  return new Promise((resolve) => {
    const el = screen(`
      <form class="login-form">
        <header><h2>Join the race</h2><p class="login-sub">You are invited to trade the same chart. Pick a nickname.</p></header>
        <label>Nickname<input name="name" autocomplete="nickname" spellcheck="false" required minlength="2" maxlength="16"></label>
        <div class="login-error" role="alert"></div>
        <button type="submit" class="login-go">Join</button>
      </form>`);
    const form = el.querySelector('form');
    const go = el.querySelector('.login-go');
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      const error = el.querySelector('.login-error');
      error.textContent = '';
      try {
        const r = await fetch('/api/guest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.elements.name.value, code, key }) });
        const data = await r.json();
        if (r.ok) {
          el.remove();
          return resolve(data);
        }
        error.textContent = typeof data.detail === 'string' ? data.detail : 'That didn’t work. Try another nickname.';
      } catch {
        error.textContent = 'Can’t reach the host. Ask if their app is still open.';
      }
      go.disabled = false;
    };
  });
}

// Resolves with { name } once signed in.
export async function showLogin({ old = false } = {}) {
  const needsInvite = await fetch('/api/config').then((r) => r.json()).then((c) => c.invite).catch(() => false);
  return new Promise((resolve) => {
    let creating = false;
    const el = screen(`
      <form class="login-form">
        <div class="login-tabs" role="group" aria-label="Log in or create an account">
          <button type="button" data-mode="in">Log in</button>
          <button type="button" data-mode="up">Create account</button>
        </div>
        <header><h2></h2><p class="login-sub"></p></header>
        <label>Name<input name="name" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="32"></label>
        <label>Password
          <span class="login-pass">
            <input name="password" type="password" required minlength="8" maxlength="200">
            <button type="button" class="login-eye">Show</button>
          </span>
        </label>
        <label class="login-invite">Invite code<input name="invite" autocomplete="off" autocapitalize="none"></label>
        <div class="login-error" role="alert"></div>
        <button type="submit" class="login-go"></button>
      </form>`);
    const form = el.querySelector('form');
    const error = el.querySelector('.login-error');
    const eye = el.querySelector('.login-eye');
    const go = el.querySelector('.login-go');
    el.querySelector('.login-tabs').hidden = old; // old accounts can only be opened, not made
    const paint = () => {
      el.querySelector('h2').textContent = creating ? 'Start your journal' : 'Welcome back';
      el.querySelector('.login-sub').textContent = creating ? 'Your trades and progress are saved to your account.' : old ? 'Your old account on this computer. You move it online next.' : 'Log in to continue your backtest.';
      go.textContent = creating ? 'Create account' : 'Log in';
      el.querySelector('.login-invite').hidden = !(creating && needsInvite);
      el.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'up') === creating)));
      el.querySelector('.login-tabs').classList.toggle('up', creating);
      form.password.autocomplete = creating ? 'new-password' : 'current-password';
      form.password.placeholder = creating ? 'At least 8 characters' : '';
      error.textContent = '';
    };
    el.querySelectorAll('[data-mode]').forEach((b) => {
      b.onclick = () => {
        creating = b.dataset.mode === 'up';
        paint();
      };
    });
    eye.onclick = () => {
      const hidden = form.password.type === 'password';
      form.password.type = hidden ? 'text' : 'password';
      eye.textContent = hidden ? 'Hide' : 'Show';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      error.textContent = '';
      const body = { name: form.elements.name.value, password: form.password.value, invite: form.invite.value };
      try {
        const r = await fetch(creating ? '/api/register' : '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await r.json();
        if (r.ok) {
          el.remove();
          return resolve(data);
        }
        error.textContent = typeof data.detail === 'string' ? data.detail : 'That didn’t work. Check the fields.';
      } catch {
        error.textContent = 'Can’t reach the server.';
      }
      go.disabled = false;
    };
    paint();
  });
}

// The app's sign-in: a Supabase account by email. `current` is an account of this computer that is signed in
// but not yet online (its progress goes with it). Resolves with { name, cloud }, or { old: true }.
export function showCloudLogin(current) {
  return new Promise((resolve) => {
    let creating = Boolean(current) && !current.cloud;
    const el = screen(`
      <form class="login-form" novalidate>
        <div class="login-tabs" role="group" aria-label="Log in or create an account">
          <button type="button" data-mode="in">Log in</button>
          <button type="button" data-mode="up">Create account</button>
        </div>
        <header><h2></h2><p class="login-sub"></p></header>
        <label class="login-name">Name<input name="nick" autocomplete="nickname" maxlength="24" spellcheck="false"></label>
        <label>Email<input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false"></label>
        <label>Password
          <span class="login-pass">
            <input name="password" type="password" maxlength="72">
            <button type="button" class="login-eye">Show</button>
          </span>
        </label>
        <div class="login-error" role="alert"></div>
        <button type="submit" class="login-go"></button>
        <button type="button" class="login-old"></button>
      </form>`);
    const form = el.querySelector('form');
    const error = el.querySelector('.login-error');
    const eye = el.querySelector('.login-eye');
    const go = el.querySelector('.login-go');
    const other = el.querySelector('.login-old');
    other.textContent = current ? 'Log out' : 'I had an account on this computer before';
    const paint = () => {
      el.querySelector('h2').textContent = current && !current.cloud ? 'Move your account online' : creating ? 'Start your journal' : 'Welcome back';
      el.querySelector('.login-sub').textContent = current && !current.cloud ? `${current.name} on this computer needs an email sign-in. Your progress moves with it.`
        : creating ? 'Your trades and progress are saved to your account.' : 'Log in to continue your backtest.';
      go.textContent = creating ? 'Create account' : 'Log in';
      el.querySelector('.login-name').hidden = !creating;
      el.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'up') === creating)));
      el.querySelector('.login-tabs').classList.toggle('up', creating);
      form.password.autocomplete = creating ? 'new-password' : 'current-password';
      form.password.placeholder = creating ? 'At least 8 characters' : '';
      error.textContent = '';
    };
    el.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { creating = b.dataset.mode === 'up'; paint(); }; });
    eye.onclick = () => {
      const hidden = form.password.type === 'password';
      form.password.type = hidden ? 'text' : 'password';
      eye.textContent = hidden ? 'Hide' : 'Show';
    };
    other.onclick = async () => {
      if (current) {
        await fetch('/api/logout', { method: 'POST' });
        return location.reload();
      }
      el.remove();
      resolve({ old: true });
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const email = form.email.value.trim();
      const password = form.password.value;
      const name = form.nick.value.trim();
      if (creating && !name) return (error.textContent = 'Enter the name others will see.');
      if (!email.includes('@') || password.length < 8) return (error.textContent = 'Enter your email and a password of at least 8 characters.');
      go.disabled = true;
      error.textContent = '';
      try {
        const data = await authenticate(email, password, creating, name);
        if (!data) {
          creating = false;
          paint();
          error.textContent = 'Check your email, click the confirmation link, then log in here.';
        } else {
          const r = await fetch('/api/cloud-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: data.access_token }) });
          const account = await r.json();
          if (!r.ok) throw new Error(account.detail);
          adopt(account.name, data);
          el.remove();
          return resolve({ ...account, cloud: true });
        }
      } catch (problem) {
        error.textContent = problem.message || 'That didn’t work. Try again.';
      }
      go.disabled = false;
    };
    paint();
  });
}

// Shown once, when an old account and its cloud account both hold progress. Resolves to 'cloud' or 'here'.
export function showChoice() {
  return new Promise((resolve) => {
    const el = screen(`
      <div class="login-form">
        <header><h2>Which progress should stay?</h2><p class="login-sub">Both this computer and your account have progress. The one you pick replaces the other.</p></header>
        <button type="button" class="login-go" data-w="cloud">Use my account’s</button>
        <button type="button" class="login-go" data-w="here">Use this computer’s</button>
      </div>`);
    el.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { el.remove(); resolve(b.dataset.w); }; });
  });
}
