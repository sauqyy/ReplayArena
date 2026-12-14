// Small helpers shared by the lobby and the in-race overlay.
export async function call(path, body) {
  const r = await fetch(`/api/lobby${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) location.reload();
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(typeof data.detail === 'string' ? data.detail : 'That didn’t work. Check the fields.');
    e.status = r.status;
    throw e;
  }
  return data;
}
export const post = (path, body = {}) => call(path, body);

export const COLORS = ['#7ea0ff', '#f0b35a', '#c58cf0', '#3fd0b4', '#f0808a', '#7fd0f0', '#d6d36a', '#f08cc4'];
export const money = (v) => `${v < -0.5 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
export const signed = (v) => `${v > 0.5 ? '+' : ''}${money(v)}`;
export const tone = (v) => (v > 0.5 ? 'pos' : v < -0.5 ? 'neg' : '');
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const clock = (sec) => {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

// Players with their colour and profit, best first. Someone who has not reported yet stands at zero.
export const standings = (view) => view.players
  .map((p, i) => ({ ...p, color: COLORS[i % COLORS.length], me: p.name === view.me, profit: (p.equity ?? view.settings.account) - view.settings.account }))
  .sort((a, b) => b.profit - a.profit);
export const label = (p) => p.display || p.name;
export const avatar = (p, size = '') => (p.picture
  ? `<img class="avatar ${size}" style="--c:${p.color}" src="${esc(p.picture)}" alt="">`
  : `<span class="avatar ${size}" style="--c:${p.color}">${esc(label(p)[0].toUpperCase())}</span>`);
