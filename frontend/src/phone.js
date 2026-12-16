// "Play on your phone": a private link that opens the backtester on the owner's phone, signed in as them.
// The app stays covered while the link is on, so the computer cannot overwrite what the phone plays.
// Stopping signs the phone out and reloads, which brings the phone's progress back here.
import { flush } from './sync.js';

export async function openPhone() {
  if (document.getElementById('phone')) return;
  const box = document.createElement('div');
  box.id = 'phone';
  box.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="ph-title">
    <h2 id="ph-title">Play on your phone</h2>
    <p data-status aria-live="polite">Getting a link…</p>
  </div>`;
  document.body.append(box);
  const card = box.firstElementChild;
  const fail = (text) => {
    card.innerHTML = `<h2 id="ph-title">Play on your phone</h2><p role="alert"></p><div class="row"><button type="button">Close</button></div>`;
    card.querySelector('p').textContent = text;
    card.querySelector('button').onclick = () => box.remove();
  };

  // the phone reads the computer's save, so everything has to be in it first
  if (!(await flush())) return fail('Your latest progress could not be saved yet. Try again in a moment.');
  const r = await fetch('/api/phone', { method: 'POST' }).catch(() => null);
  const data = await r?.json().catch(() => null);
  if (!r?.ok) return fail(data?.detail ?? 'Could not get a link. Check your connection and try again.');

  card.innerHTML = `<h2 id="ph-title">Play on your phone</h2>
    <p>Send this link to your own phone and open it there. Do not share it: anyone who has it can use your account until you stop.</p>
    <input readonly aria-label="Phone link">
    <p>Keep this screen open while you play. When you are done, stop here to get your progress back on this computer.</p>
    <div class="row"><button type="button" data-copy>Copy link</button><button type="button" class="main" data-stop>Stop and continue here</button></div>`;
  const field = card.querySelector('input');
  field.value = data.link;
  field.onfocus = () => field.select();
  const copy = card.querySelector('[data-copy]');
  copy.onclick = () => navigator.clipboard.writeText(data.link).then(() => { copy.textContent = 'Copied'; }, () => field.select());
  card.querySelector('[data-stop]').onclick = async () => {
    const stopped = await fetch('/api/phone', { method: 'DELETE' }).catch(() => null);
    if (stopped?.ok) location.reload();
  };
  copy.focus();
}
