// Sync on the screen: the "Sync" card in Settings and the "Change sync code" sheet. Owner: Architect.
// Rules: sync.js. Used by js/app.js only. Every text the user typed goes in as text, never as markup.
import * as ui from './ui.js';
import { daysAgo } from './backup.js';
import { parseCode, CODE_WORDS } from './crypt.js';

const { h } = ui;

export function ago(ms, nowMs) {
  const min = Math.floor((nowMs - ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  return daysAgo(ms, nowMs);
}

const REASONS = {
  wrong_code: 'This sync code is not accepted. Check the words.',
  length: `A sync code has ${CODE_WORDS} words.`,
  not_set_up: 'Sync is not set up on the server yet (see README, "Sync").',
  no_copy: 'No safety copy could be saved on this device, so nothing was changed. Export a backup first.',
  offline: 'No connection. Try again when you are online.',
  error: 'The server is busy. Try again later.',
  too_big: 'Too much data for one sync. Nothing was sent.',
  changed_elsewhere: 'The code was changed on another device. Enter the current sync code.',
  locked: 'The sync code is not accepted. Enter the current sync code.',
  pending: 'A change of the code is not finished yet.',
  off: 'Sync is off.',
};
const reasonText = (r) => (r.reason === 'unknown_words' ? `Unknown word${r.unknown.length > 1 ? 's' : ''}: ${r.unknown.join(', ')}.` : REASONS[r.reason] ?? 'That did not work.');

/** six words, numbered, as plain text */
const codeBox = (words) => h('ol', { class: 'sync__code', 'aria-label': 'New sync code' }, words.map((w) => h('li', {}, w)));

export function createSyncView({ sync, store, safety, onRestore, now = () => Date.now() }) {
  let box = null;
  let busy = ''; // what runs now ('Checking code…'); buttons are disabled meanwhile
  let message = null; // { text, danger }
  let copy = null; // newest safety copy { at } once known

  const loadCopy = () => safety?.latest().then((c) => { copy = c ? { at: c.at } : null; redraw(); }).catch(() => {});

  function redraw() {
    if (!box) return;
    const hadFocus = box.el.contains(document.activeElement);
    box.draw();
    if (hadFocus) (box.el.querySelector('.sync__message') ?? box.el.querySelector('input, button'))?.focus?.({ preventScroll: true });
  }
  store.subscribe((c) => { if (c.kind === 'doc' && c.module === 'core' && c.name === 'sync') redraw(); });

  async function act(label, fn) {
    if (busy) return;
    busy = label;
    message = null;
    redraw();
    try { await fn(); } catch (err) { console.warn('[sync]', err); message = { text: 'That did not work. Try again.', danger: true }; }
    finally { busy = ''; redraw(); }
  }
  const btn = (label, onClick, props = {}) => ui.button({ label, size: 'sm', disabled: !!busy, onClick, ...props });
  const text = (t, cls) => h('p', { class: ['fq-card__subtitle', cls] }, t);

  function codeForm(label, onCode) {
    const field = ui.input({ type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'six words', 'aria-label': 'Sync code', disabled: !!busy });
    const go = () => onCode(field.value);
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    return h('div', { class: 'sync__form' }, field, btn(label, go, { variant: 'primary' }));
  }

  function turnOn(input) {
    return act('Checking code…', async () => {
      const r = await sync.turnOn(input);
      if (!r.ok) { message = { text: reasonText(r), danger: true }; return; }
      message = { text: r.status === 'offline' ? 'Sync is on. It starts as soon as you are online.' : 'Sync is on.' };
    }).then(loadCopy);
  }

  function status(s) {
    const pending = sync.pendingCount();
    const waiting = pending ? ` · ${pending} change${pending > 1 ? 's' : ''} waiting` : '';
    const last = s.lastOk ? `Last sync: ${ago(s.lastOk, now())}` : 'Not synced yet';
    if (s.status === 'offline') return [`No connection · ${last}${waiting}`, 'It tries again by itself.'];
    if (s.status === 'error') return [`Not synced · ${last}${waiting}`, 'The server is busy. It tries again later.'];
    if (s.status === 'too_big') return ['Not synced', REASONS.too_big];
    if (s.status === 'not_set_up') return ['Not synced', REASONS.not_set_up];
    return [`On · ${last}${waiting}`, null];
  }

  function onCard(s) {
    if (s.status === 'locked') {
      return [h('p', { class: 'backup__last' }, 'Sync code not accepted'),
        text('It may have been changed on another device. Enter the current code. Your changes on this device are kept and sent once the code is right.'),
        codeForm('Continue', turnOn), btn('Turn off', () => act('', async () => sync.turnOff()), { variant: 'ghost' })];
    }
    if (s.status === 'change_pending') {
      return [h('p', { class: 'backup__last' }, 'Changing the sync code did not finish'),
        text('The old code still counts on this device. Your new code is kept: try again, or keep the old one.'),
        h('div', { class: 'fq-row' },
          btn('Try again', () => act('Changing code…', async () => { const r = await sync.retryChange(); message = r.ok ? { text: 'Sync code changed. Enter it on your other devices.' } : { text: reasonText(r), danger: true }; }), { variant: 'primary' }),
          btn('Keep old code', () => act('', async () => { sync.keepOldCode(); message = { text: 'The old code stays.' }; })))];
    }
    const [line, hint] = status(s);
    return [h('p', { class: 'backup__last' }, line), hint && text(hint),
      text('Encrypted on this device: your Netlify site stores only data it cannot read.'),
      h('div', { class: 'fq-row' },
        btn('Sync now', () => act('Syncing…', async () => { const r = await sync.run({ manual: true }); if (r.status !== 'ok') message = { text: REASONS[r.status] ?? reasonText({ reason: r.status }), danger: true }; else message = { text: r.applied ? 'Synced. New data from your other devices.' : 'Synced.' }; }), { variant: 'primary' }),
        btn('Change sync code', () => openChange()),
        btn('Turn off', () => act('', async () => { sync.turnOff(); message = { text: 'Sync is off. Your data stays on this device. To turn it on again you need the code.' }; }))),
      h('div', { class: 'fq-row' }, btn('Delete cloud data', () => deleteCloud(), { variant: 'danger' }))];
  }

  function offCard(s) {
    const why = s.status === 'wiped' ? 'The cloud data was deleted on another device, so sync turned off here. Your data stays on this device.' : null;
    return [h('p', { class: 'backup__last' }, 'Off'),
      why && text(why),
      text(`This is your sign-in: your phone and computer share their data, end-to-end encrypted, and photo analysis works online. Enter your ${CODE_WORDS}-word sync code. A safety copy of this device is made first.`),
      codeForm('Turn on', turnOn)];
  }

  async function deleteCloud() {
    const ok = await ui.confirmDialog({ title: 'Delete cloud data?', text: 'This deletes all your FitQuest data on your Netlify site. Your other devices stop syncing at their next sync. The data on every device stays. Sync turns off on this device.', confirmLabel: 'Delete cloud data', danger: true });
    if (!ok) return;
    await act('Deleting…', async () => {
      const r = await sync.deleteCloud();
      message = r.ok ? { text: 'Cloud data deleted. Sync is off.' } : { text: reasonText(r), danger: true };
    });
  }

  async function restore() {
    const ok = await ui.confirmDialog({ title: 'Restore safety copy?', text: `The data on this device goes back to the copy from ${daysAgo(copy.at, now())}, made before sync. Sync turns off on this device first, so your other devices do not change.`, confirmLabel: 'Restore', danger: true });
    if (ok) await act('Restoring…', async () => { const c = await safety.latest(); if (!c) return; sync.turnOff(); onRestore(c.dump); });
  }

  /** "Change sync code": show the new words, then two of them must be typed before anything is sent. */
  function openChange() {
    const words = sync.newCode();
    const pick = [0, 1, 2, 3, 4, 5].sort(() => Math.random() - 0.5).slice(0, 2).sort((a, b) => a - b);
    ui.sheet({
      title: 'Change sync code',
      content: (close) => {
        const body = h('div', { class: 'fq-form' });
        const step1 = () => {
          ui.clear(body).append(
            h('p', {}, 'Use this if your code may be known to someone else. The old code stops working at once; every other device then needs the new one.'),
            codeBox(words),
            text(`Write these ${CODE_WORDS} words down and keep them safe. FitQuest cannot show them again.`),
            ui.button({ label: 'I wrote them down', variant: 'primary', block: true, onClick: step2 }));
        };
        const step2 = () => {
          const fields = pick.map((i) => ui.field({ label: `Word ${i + 1}`, input: ui.input({ type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' }) }));
          const note = text('');
          const change = ui.button({ label: 'Change code', variant: 'primary', block: true, onClick: async () => {
            const typed = fields.map((f) => parseCode(f.querySelector('input').value).words.join(' '));
            if (typed.some((t, j) => t !== words[pick[j]])) { note.textContent = 'These words do not match. Check your note.'; return; }
            change.disabled = true;
            note.textContent = 'Changing code… (this takes a few seconds)';
            await act('Changing code…', async () => {
              const r = await sync.changeCode(words);
              message = r.ok ? { text: 'Sync code changed. Enter it on your other devices.' } : { text: reasonText(r), danger: true };
            });
            close();
          } });
          ui.clear(body).append(h('p', {}, 'Type two words of the new code to check your note.'), ...fields, note,
            h('div', { class: 'fq-row' }, ui.button({ label: 'Show words again', variant: 'ghost', onClick: step1 }), change));
          fields[0].querySelector('input').focus();
        };
        step1();
        return body;
      },
    });
  }

  function render() {
    const s = sync.state();
    return ui.card({ title: 'Sync', subtitle: 'Between your own devices', class: 'sync' },
      h('div', { class: 'backup__part' },
        ...(s.on ? onCard(s) : offCard(s)),
        busy && text(busy, 'sync__busy'),
        message && h('p', { class: ['sync__message', message.danger && 'sync__message--danger'], role: 'status', tabindex: '-1' }, message.text),
        copy && h('div', { class: 'fq-row' }, text(`Safety copy from ${daysAgo(copy.at, now())} (before sync)`), btn('Restore', restore, { variant: 'ghost' }))));
  }

  return {
    /** Settings → Sync */
    settings() {
      message = null;
      box = { el: h('div', {}), draw() { ui.clear(box.el); box.el.append(render()); } };
      box.draw();
      loadCopy();
      return box.el;
    },
  };
}
