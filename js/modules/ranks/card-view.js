// Ranks: "Share rank card": preview, name on/off, share, save. Owner: Rank Developer. The picture itself: card.js.
// The file is finished before the buttons work: phones only open the share menu directly in a tap.
import * as files from '../../core/files.js';
import { loadFigure } from './figure.js';
import { tierLabel } from './logic.js';
import { cardModel, renderCard } from './card.js';

/** render/load can be replaced in tests. */
export function openCard(ctx, view, { render = renderCard, load = loadFigure } = {}) {
  const { ui } = ctx;
  const today = ui.todayKey();
  const name = String(ctx.profile.get()?.name ?? '').trim();
  let withName = false; // off every time
  let file = null;
  let url = null;
  let job = 0; // only the newest picture counts
  let closed = false;

  const preview = ui.h('div', { class: 'ranks-card__preview' });
  const note = ui.h('p', { class: ['fq-card__subtitle', 'ranks-card__note'], role: 'status' });
  const shareBtn = ui.button({ label: 'Share', variant: 'primary', onClick: onShare });
  const saveBtn = ui.button({ label: 'Save image', onClick: onSave });
  shareBtn.hidden = true;

  function drop() {
    file = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    shareBtn.disabled = true;
    saveBtn.disabled = true;
  }

  async function make() {
    const mine = ++job;
    drop();
    note.textContent = '';
    preview.setAttribute('aria-busy', 'true');
    let figureMissing = true;
    try {
      const model = cardModel(view, { date: ui.fmtDate(today, { day: 'numeric', month: 'short', year: 'numeric' }), name: withName ? name : '' });
      const markup = await load(model.sex);
      figureMissing = false;
      const blob = await render(model, markup);
      if (closed || mine !== job) return;
      file = new File([blob], `fitquest-rank-${today}.png`, { type: 'image/png' });
      url = URL.createObjectURL(file);
      ui.clear(preview).append(ui.h('img', { class: 'ranks-card__img', src: url, width: 1080, height: 1350,
        alt: `Rank card${model.name ? ` of ${model.name}` : ''}: ${tierLabel(model.tier)}, strength score ${model.score}. ${model.lifts.map((l) => `${l.name} ${tierLabel(l.tier)}`).join(', ')}` }));
      shareBtn.hidden = !files.canShare(file);
      shareBtn.disabled = false;
      saveBtn.disabled = false;
    } catch (err) {
      if (closed || mine !== job) return;
      console.warn('[ranks] rank card failed', err);
      ui.clear(preview).append(ui.h('div', { class: 'ranks-card__failed' },
        ui.h('p', { role: 'status' }, figureMissing ? 'The figure could not be loaded, so there is no card yet.' : 'The card could not be created.'),
        ui.button({ label: 'Try again', size: 'sm', onClick: make })));
    } finally { if (mine === job) preview.removeAttribute('aria-busy'); }
  }

  /** Closing the share menu is not an error: nothing happens. */
  async function openShare() {
    note.textContent = '';
    if (await files.share(file) === 'refused' && !closed) note.textContent = 'Sharing did not work on this device.';
  }
  function onShare() { return file && openShare(); }
  function onSave() {
    if (!file) return null;
    if (files.isIosApp() && files.canShare(file)) return openShare(); // downloads do nothing there; the menu has "Save Image"
    try { files.download(file); note.textContent = 'Look for the image in your downloads.'; }
    catch (err) { console.warn('[ranks] download failed', err); note.textContent = 'Saving did not work on this device.'; }
    return null;
  }

  ui.sheet({
    title: 'Share rank card',
    onClose: () => { closed = true; drop(); },
    content: ui.h('div', { class: 'fq-form' },
      preview,
      name ? ui.field({ label: 'Name on the card', input: ui.segmented({ label: 'Name on the card', value: 'off',
        options: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }], onChange: (v) => { withName = v === 'on'; make(); } }) }) : null,
      ui.h('div', { class: 'fq-row' }, shareBtn, saveBtn),
      note,
      ui.h('p', { class: 'fq-card__subtitle' }, 'Made on this device. No weights, no body data.')),
  });
  return make();
}
