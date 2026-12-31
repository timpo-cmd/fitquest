// Photo logging sheet: sign-in -> privacy note -> camera/file -> analysis -> logged at once -> change / undo. Owner: Nutrition Developer.
// The picture stays in this closure and is dropped with the sheet.
import { rescale } from './photo.js';

// errors a second try with the same picture cannot fix
const FINAL = ['unauthorized', 'limit_reached', 'payload_too_large', 'bad_request'];

/**
 * open(title, content, onClose) shows the sheet.
 * save(items, mealGroup, replaceIds) logs them (replacing replaceIds) and returns { ids, mealGroup }, null = refused.
 * remove(ids) takes them out again. account: the shell's sign-in { signedIn, token, openSignIn, sync } (may be missing).
 * fallbacks: [{ label, run }] offered when the analysis fails; signedOutFallbacks when the sign-in is missing.
 */
export function photoSheet({ ui, db, photo, account, open, mealSelect, save, remove, fallbacks, signedOutFallbacks = fallbacks }) {
  const consent = db.doc('photoConsent', { local: true });
  const getUserMedia = photo.getUserMedia;
  const body = ui.h('div', { class: 'fq-form nutrition-photo' });
  let sheet = null;
  let closed = false;
  let stream = null;
  let request = null; // AbortController of the running step

  const note = (text) => ui.h('p', { class: 'fq-card__subtitle' }, text);
  const cancel = () => ui.button({ label: 'Cancel', variant: 'ghost', block: true, onClick: () => sheet.close() });
  const show = (...nodes) => body.replaceChildren(...nodes.filter(Boolean));
  const actions = (list) => ui.h('div', { class: 'fq-row nutrition-actions' }, list.map((f) => ui.button({ label: f.label, onClick: f.run })));
  const busy = (title, hint) => show(
    ui.h('div', { class: 'nutrition-busy', role: 'status' }, ui.h('span', { class: 'nutrition-spinner', 'aria-hidden': 'true' }), ui.h('p', {}, title)),
    hint ? note(hint) : null, cancel());
  const signInButton = () => ui.button({ label: 'Sign in', variant: 'primary', block: true, onClick: () => { sheet.close(); account?.openSignIn(); } });
  const line = (m) => `${ui.fmt(m.calories)} kcal · P ${ui.fmt(m.protein, 1)} · C ${ui.fmt(m.carbs, 1)} · F ${ui.fmt(m.fat, 1)}`;
  const chip = (item) => {
    const low = item.confidence < 0.6;
    return ui.h('span', { class: ['fq-chip', low && 'nutrition-unsure'] }, `${Math.round(item.confidence * 100)}% sure${low ? ' – please check' : ''}`);
  };

  function stopCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function privacy() {
    show(
      ui.h('p', {}, photo.needsSignIn
        ? 'Your photo is sent through your Netlify site to Anthropic (Claude) to estimate the food on it.'
        : 'Your photo is sent to Anthropic (Claude) through the local FitQuest server to estimate the food on it.'),
      note('The result is added to your log right away. You can change or undo it.'),
      note('FitQuest does not save the photo. Avoid pictures with people or personal documents. The results are estimates.'),
      ui.button({ label: 'I understand, continue', variant: 'primary', block: true, onClick: () => { consent.set(true); picker(); } }),
      cancel());
  }

  /** Before any photo is taken, so nothing is sent without a sign-in. */
  function signedOut() {
    show(
      ui.h('p', { role: 'status' }, 'Sign in to analyze photos.'),
      note('Enter your 6-word sync code. Use the same words on your phone and laptop.'),
      signInButton(),
      note('Or add the food without a photo:'),
      actions(signedOutFallbacks),
      cancel());
  }

  function filePicker(label, extra = {}) {
    const input = ui.h('input', { class: 'fq-input nutrition-file', type: 'file', accept: 'image/*', ...extra });
    input.addEventListener('change', () => { const file = input.files?.[0]; if (file) prepare(file); });
    return ui.field({ label, input });
  }

  function picker(message) {
    stopCamera();
    const video = ui.h('video', { class: 'nutrition-video', playsinline: true, muted: true, hidden: true });
    const status = ui.h('p', { class: 'fq-card__subtitle', 'aria-live': 'polite' }, message ?? '');
    const shoot = ui.button({ label: 'Take photo', variant: 'primary', block: true, onClick: () => {
      if (!stream || video.videoWidth === 0) return;
      prepare(video);
    } });
    shoot.hidden = true;
    const start = ui.button({ label: 'Open camera', block: true, onClick: async () => {
      start.disabled = true;
      try {
        const media = await getUserMedia({ video: { facingMode: 'environment' } });
        if (closed || !body.contains(video)) { media.getTracks().forEach((t) => t.stop()); return; }
        stream = media;
        video.srcObject = media;
        video.muted = true;
        video.hidden = false;
        shoot.hidden = false;
        start.hidden = true;
        await video.play?.();
      } catch {
        stopCamera();
        video.hidden = true;
        shoot.hidden = true;
        status.textContent = 'Camera not available. Choose a photo instead.';
      }
    } });
    show(
      getUserMedia ? start : filePicker('Take a photo', { capture: 'environment' }),
      video, getUserMedia ? shoot : null, status,
      filePicker('Choose from gallery or files'),
      cancel());
  }

  /** Compress on the device; a video source is grabbed before the camera stops. */
  async function prepare(source) {
    const mine = (request = new AbortController());
    let image;
    try {
      const pending = photo.compress(source);
      busy('Preparing the photo…');
      image = await pending;
    } catch (e) {
      if (!mine.signal.aborted) failed(e);
      return;
    } finally {
      stopCamera();
    }
    if (!mine.signal.aborted) analyze(image);
  }

  async function analyze(image) {
    const mine = (request = new AbortController());
    busy('Analyzing your photo…', 'This can take up to a minute.');
    try {
      const items = await photo.analyze(image, { signal: mine.signal, token: account?.signedIn() ? account.token() : undefined });
      if (!mine.signal.aborted) enter(items);
    } catch (e) {
      if (!mine.signal.aborted) failed(e, image);
    }
  }

  function failed(error, image) {
    show(
      ui.h('p', { role: 'alert' }, error.message),
      error.code === 'unauthorized' ? signInButton() : null,
      image && !FINAL.includes(error.code) ? ui.button({ label: 'Try again', variant: 'primary', block: true, onClick: () => analyze(image) }) : null,
      error.code === 'unauthorized' || error.code === 'limit_reached' ? null : ui.button({ label: 'Choose another photo', block: true, onClick: () => picker() }),
      note('Or add the food by hand:'),
      actions(fallbacks),
      cancel());
  }

  /** The result goes into the log at once. If storing fails, the list stays open to save it again. */
  function enter(items) {
    const meal = mealSelect();
    const saved = store(items.map((item) => ({ item, grams: item.grams })), meal.value, []);
    if (saved) added(saved);
    else review(items.map((item) => ({ item, grams: item.grams })), meal.value, null);
  }

  function store(parts, mealGroup, replaceIds) {
    const saved = save(parts.map((p) => ({ name: p.item.name, ...rescale(p.item, p.grams) })), mealGroup, replaceIds);
    return saved ? { ...saved, parts } : null;
  }

  /** Tells whether the entry has reached the account. Nothing to tell when signed out. */
  function accountState() {
    if (!account?.signedIn()) return null;
    const el = ui.h('p', { class: 'fq-card__subtitle nutrition-account', role: 'status' }, 'Saving to your account…');
    account.sync().catch(() => 'waiting').then((r) => {
      el.textContent = r === 'saved' ? 'Saved to your account ✓' : 'Saved on this device. It reaches your account later.';
    });
    return el;
  }

  /** parts: [{ item, grams }] as logged; saved: { ids, mealGroup, label }. */
  function added({ parts, ids, mealGroup, label }) {
    const sum = { calories: 0, protein: 0, carbs: 0, fat: 0 };
    const rows = parts.map(({ item, grams }) => {
      const m = rescale(item, grams);
      for (const k in sum) sum[k] += m[k];
      return ui.h('li', { class: 'fq-list-item nutrition-item' },
        ui.h('div', { class: 'fq-list-item__main' },
          ui.h('div', { class: 'fq-list-item__title' }, item.name),
          chip(item),
          ui.h('span', { class: 'fq-list-item__meta' }, `${ui.fmt(grams)} g · ${line(m)}`)));
    });
    show(
      ui.h('p', { class: 'nutrition-preview', role: 'status' }, `✓ Added to ${label}`),
      ui.h('ul', { class: 'fq-list' }, rows),
      ui.h('p', { class: 'nutrition-preview' }, `Total: ${line(sum)}`),
      accountState(),
      ui.button({ label: 'Done', variant: 'primary', block: true, onClick: () => sheet.close() }),
      ui.h('div', { class: 'fq-row' },
        ui.button({ label: 'Change', onClick: () => review(parts, mealGroup, { parts, ids, mealGroup, label }) }),
        ui.button({ label: 'Undo', variant: 'ghost', onClick: () => {
          if (!remove(ids)) return;
          sheet.close();
          // the removal has to reach the account too
          if (account?.signedIn()) account.sync().catch(() => {});
        } })),
      note('Estimates from your photo.'));
  }

  /** Editable list; logged = what is in the log now (null = nothing yet), replaced on save. */
  function review(parts, mealGroup, logged) {
    const meal = mealSelect();
    meal.value = mealGroup;
    const total = ui.h('p', { class: 'nutrition-preview', 'aria-live': 'polite' });
    const confirm = ui.button({ label: '', type: 'submit', variant: 'primary', block: true });
    const list = ui.h('ul', { class: 'fq-list' });
    let done = false;

    const gramsOf = (row) => {
      const v = ui.parseNumber(row.input.value);
      return Number.isFinite(v) && v > 0 && v <= 10000 ? v : null;
    };
    const rows = parts.map(({ item, grams }) => {
      const input = ui.numberInput({ min: '0', value: ui.inputValue(grams) });
      const values = ui.h('span', { class: 'fq-list-item__meta' });
      const row = { item, input, values };
      const remove = ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete ${item.name}`, onClick: () => {
        rows.splice(rows.indexOf(row), 1);
        row.el.remove();
        update();
      } }, '✕');
      row.el = ui.h('li', { class: 'fq-list-item nutrition-item' },
        ui.h('div', { class: 'fq-list-item__main' },
          ui.h('div', { class: 'fq-list-item__title' }, item.name),
          chip(item),
          ui.field({ label: 'Grams', input }),
          values),
        remove);
      input.addEventListener('input', () => update());
      list.append(row.el);
      return row;
    });

    function update() {
      const sum = { calories: 0, protein: 0, carbs: 0, fat: 0 };
      for (const row of rows) {
        const grams = gramsOf(row);
        const m = grams == null ? null : rescale(row.item, grams);
        row.values.textContent = m ? line(m) : 'Enter the grams.';
        for (const k in sum) sum[k] += m?.[k] ?? 0;
      }
      total.textContent = rows.length ? `Total: ${line(sum)}` : 'No items left.';
      confirm.textContent = logged ? 'Save changes' : `Log ${rows.length} ${rows.length === 1 ? 'item' : 'items'}`;
      confirm.disabled = rows.length === 0;
    }

    function submit() {
      if (done || !rows.length) return;
      if (rows.some((r) => gramsOf(r) == null)) { ui.toast('Enter the grams for every item (above 0).', { variant: 'danger' }); return; }
      const saved = store(rows.map((r) => ({ item: r.item, grams: gramsOf(r) })), meal.value, logged?.ids ?? []);
      if (!saved) return;
      done = true;
      added(saved);
    }

    update();
    show(
      note(logged ? 'Correct the portions or remove items, then save.' : 'This could not be saved. Check the list and log it.'),
      ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => { e.preventDefault(); submit(); } },
        list, total, ui.field({ label: 'Meal', input: meal }), confirm),
      logged ? ui.button({ label: 'Back', variant: 'ghost', block: true, onClick: () => added(logged) }) : cancel());
  }

  sheet = open('Photo', () => body, () => {
    closed = true;
    request?.abort();
    stopCamera();
  });
  if (photo.needsSignIn && !account?.signedIn()) signedOut();
  else if (consent.get(false)) picker();
  else privacy();
}
