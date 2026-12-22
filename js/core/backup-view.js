// Backup on the screen: the quiet card on the start pages and the "Your data" part of Settings. Owner: Architect.
// Rules and storage: backup.js. Used by js/app.js only.
import * as ui from './ui.js';
import * as files from './files.js';
import { daysAgo, keepData } from './backup.js';

const { h } = ui;
const PRIVATE_HINT = 'The file contains personal data (weight, meals, workouts). Keep it in a safe place of your own.';

export function createBackupView({ store, backup, now = () => Date.now(), where = () => 'Stored only on this device' }) {
  let running = false; // an export is under way (share menu open)
  let blocked = false; // this device neither shared nor downloaded the file by itself: offer "Download instead"
  let card = null; // { el, draw } of the start page that is open
  let box = null; // the same for Settings

  function redraw() {
    for (const view of [card, box]) {
      if (!view) continue;
      const hadFocus = view.el.contains(document.activeElement);
      view.draw();
      if (hadFocus) (view.el.querySelector('.backup__title') ?? document.getElementById('screen'))?.focus?.({ preventScroll: true });
    }
  }
  /** Runs a change of the backup state; a full storage must not break anything. */
  function change(fn) {
    try { fn(); return true; } catch (err) { ui.toast(err.message, { variant: 'danger', duration: 5000 }); return false; } finally { redraw(); }
  }

  /** Every step up to the share menu runs directly in the tap, otherwise phones refuse to open it. */
  async function exportBackup({ onlyDownload = false } = {}) {
    if (running) { blocked = true; redraw(); return; } // the share menu never answered (or a double tap)
    running = true;
    try {
      const { at, text } = backup.create();
      const file = new File([text], `fitquest-backup-${ui.todayKey()}.json`, { type: 'application/json' });
      let how = 'download';
      if (!onlyDownload && files.isMobile() && files.canShare(file)) {
        const result = await files.share(file);
        blocked = false;
        if (result === 'cancelled') { redraw(); return; }
        if (result === 'shared') how = 'share';
        else if (files.isIosApp()) { blocked = true; redraw(); return; } // a download needs its own tap there
      }
      if (how === 'download') {
        try { files.download(file); } catch (err) { console.warn('[backup] download failed', err); blocked = true; redraw(); return; }
      }
      blocked = false;
      change(() => backup.handedOver(at, how));
      await keepData({ store, backup, userAction: true });
    } catch (err) {
      console.warn('[backup] export failed', err);
      ui.toast('Export failed. No backup was created.', { variant: 'danger', duration: 5000 });
    } finally { running = false; }
  }

  const exportButton = (props) => ui.button({ label: 'Export backup', onClick: () => exportBackup(), ...props });
  const title = (text) => h('div', { class: ['fq-card__title', 'backup__title'], tabindex: '-1' }, text);
  const text = (t) => h('p', { class: 'fq-card__subtitle' }, t);
  const instead = () => (blocked ? h('div', { class: 'backup__part' }, text('Sharing did not work on this device.'),
    ui.button({ label: 'Download instead', size: 'sm', onClick: () => exportBackup({ onlyDownload: true }) })) : null);

  function question() {
    const { at, how } = backup.state().pending;
    return h('div', { class: 'backup__part' },
      title('Is the backup file saved?'),
      text(`Exported ${daysAgo(at, now())}. ${how === 'share' ? 'Check the place you chose in the share menu.' : 'Look for it in your downloads.'} It counts as a backup once you confirm it.`),
      h('div', { class: 'fq-row' },
        ui.button({ label: 'Yes, saved', size: 'sm', variant: 'primary', onClick: () => { if (change(backup.confirm)) ui.toast('Backup noted', { variant: 'success' }); } }),
        ui.button({ label: 'Not yet', size: 'sm', onClick: () => change(backup.notYet) })));
  }
  const RETRY = ['Backup not saved yet', 'It does not count as a backup. You can export it again.'];

  function reminder(kind) {
    const { last, importedAt } = backup.state();
    const why = importedAt > (last ?? 0) ? 'You have new data since you imported your backup.'
      : last ? `Your last backup was ${daysAgo(last, now())} and you have new data since.`
        : 'Your data is stored only on this device and there is no backup yet.';
    const [head, body] = kind === 'retry' ? RETRY : ['Time for a backup', why];
    return h('div', { class: 'backup__part' }, title(head), text(body), text(PRIVATE_HINT),
      h('div', { class: 'fq-row' }, exportButton({ size: 'sm', variant: 'primary' }),
        ui.button({ label: 'Later', size: 'sm', onClick: () => change(backup.later) })),
      instead());
  }

  function view(render) {
    const v = { el: h('div', {}), draw() { ui.clear(v.el); const node = render(); if (node) v.el.append(node); } };
    v.draw();
    return v;
  }

  return {
    /** For the top of a start page, or null. Decided when the page opens, so nothing moves while it is used. */
    card() {
      card = null;
      if (!backup.notice()) return null;
      card = view(() => { const kind = backup.notice(); return kind ? ui.card({ class: 'backup' }, kind === 'question' ? question() : reminder(kind)) : null; });
      return card.el;
    },
    noCard() { card = null; },
    /** Settings → Your data */
    settings({ onImport }) {
      box = view(() => {
        const kind = backup.notice();
        return ui.card({ title: 'Your data', subtitle: where() },
          h('div', { class: 'backup__part' },
            h('p', { class: 'backup__last' }, backup.label()),
            kind === 'question' ? question() : kind === 'retry' ? h('div', {}, title(RETRY[0]), text(RETRY[1])) : null,
            text(PRIVATE_HINT),
            h('div', { class: 'fq-row' }, exportButton({ size: 'sm' }), ui.button({ label: 'Import backup', size: 'sm', onClick: onImport })),
            instead()));
      });
      return box.el;
    },
  };
}
