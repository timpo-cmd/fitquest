// Photo logging sheet: privacy note -> camera/file -> analysis -> editable review -> confirm. Owner: Nutrition Developer.
// The picture stays in this closure and is dropped with the sheet. Nothing is logged before "Log … items".
import { rescale } from './photo.js';

/**
 * open(title, content, onClose) shows the sheet; save(items, mealGroup) logs and closes it (false = refused).
 * fallbacks: [{ label, run }] offered when the analysis fails.
 * elsewhere: [{ label, run }] offered instead of the camera where no analysis exists (photo.available === false).
 */
export function photoSheet({ ui, db, photo, open, mealSelect, save, fallbacks, elsewhere = fallbacks }) {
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

  function stopCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function privacy() {
    show(
      ui.h('p', {}, 'Your photo is sent to Anthropic (Claude) through the local FitQuest server to estimate the food on it.'),
      note('FitQuest does not save the photo. Avoid pictures with people or personal documents. The results are estimates.'),
      ui.button({ label: 'I understand, continue', variant: 'primary', block: true, onClick: () => { consent.set(true); picker(); } }),
      cancel());
  }

  /** Away from the PC: say so calmly before any photo is taken, so nothing is sent anywhere. */
  function unavailable() {
    show(
      ui.h('p', { role: 'status' }, 'Photo analysis works only on your PC at home.'),
      note('Use search, barcode or a saved meal.'),
      ui.h('div', { class: 'fq-row nutrition-actions' }, elsewhere.map((f) => ui.button({ label: f.label, onClick: f.run }))),
      note('On your PC, open FitQuest at localhost:8080 to analyze a photo.'),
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
      show(note('Preparing the photo…'), cancel());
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
    show(ui.h('p', { role: 'status' }, 'Analyzing your photo…'), note('This can take up to a minute or two.'), cancel());
    try {
      const items = await photo.analyze(image, { signal: mine.signal });
      if (!mine.signal.aborted) review(items);
    } catch (e) {
      if (!mine.signal.aborted) failed(e, image);
    }
  }

  function failed(error, image) {
    show(
      ui.h('p', { role: 'alert' }, error.message),
      image ? ui.button({ label: 'Try again', variant: 'primary', block: true, onClick: () => analyze(image) }) : null,
      ui.button({ label: 'Choose another photo', block: true, onClick: () => picker() }),
      note('Or add the food by hand:'),
      ui.h('div', { class: 'fq-row nutrition-actions' }, fallbacks.map((f) => ui.button({ label: f.label, onClick: f.run }))),
      cancel());
  }

  function review(items) {
    const meal = mealSelect();
    const total = ui.h('p', { class: 'nutrition-preview', 'aria-live': 'polite' });
    const confirm = ui.button({ label: '', type: 'submit', variant: 'primary', block: true });
    const list = ui.h('ul', { class: 'fq-list' });
    let done = false;

    const gramsOf = (row) => {
      const v = ui.parseNumber(row.input.value);
      return Number.isFinite(v) && v > 0 && v <= 10000 ? v : null;
    };
    const line = (m) => `${ui.fmt(m.calories)} kcal · P ${ui.fmt(m.protein, 1)} · C ${ui.fmt(m.carbs, 1)} · F ${ui.fmt(m.fat, 1)}`;

    const rows = items.map((item) => {
      const input = ui.numberInput({ min: '0', value: String(item.grams) });
      const values = ui.h('span', { class: 'fq-list-item__meta' });
      const percent = Math.round(item.confidence * 100);
      const low = item.confidence < 0.6;
      const row = { item, input, values };
      const remove = ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete ${item.name}`, onClick: () => {
        rows.splice(rows.indexOf(row), 1);
        row.el.remove();
        update();
      } }, '✕');
      row.el = ui.h('li', { class: 'fq-list-item nutrition-item' },
        ui.h('div', { class: 'fq-list-item__main' },
          ui.h('div', { class: 'fq-list-item__title' }, item.name),
          ui.h('span', { class: ['fq-chip', low && 'nutrition-unsure'] }, `${percent}% sure${low ? ' – please check' : ''}`),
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
      confirm.textContent = `Log ${rows.length} ${rows.length === 1 ? 'item' : 'items'}`;
      confirm.disabled = rows.length === 0;
    }

    function submit() {
      if (done || !rows.length) return;
      if (rows.some((r) => gramsOf(r) == null)) { ui.toast('Enter the grams for every item (above 0).', { variant: 'danger' }); return; }
      done = save(rows.map((r) => ({ name: r.item.name, ...rescale(r.item, gramsOf(r)) })), meal.value);
    }

    update();
    show(
      note('Estimates from your photo. Check them, then confirm. Nothing is logged yet.'),
      ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => { e.preventDefault(); submit(); } },
        list, total, ui.field({ label: 'Meal', input: meal }), confirm),
      cancel());
  }

  sheet = open('Photo', () => body, () => {
    closed = true;
    request?.abort();
    stopCamera();
  });
  if (photo.available === false) unavailable();
  else if (consent.get(false)) picker();
  else privacy();
}
