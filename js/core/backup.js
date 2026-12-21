// Backup reminder: when was the last backup, is a new one due? No DOM (screens: backup-view.js). Owner: Architect.
// Doc fq:d:core:backup, only on this device: not synced, not part of a backup, not taken from one, gone after "Reset all data".
//   { last, importedAt, snoozedAt, pending: { at, how }, retry, keepAsked }   (times in epoch ms)
// The app cannot know whether an exported file was really stored. So an export is only "pending" until the user confirms it;
// the confirmed backup counts from the moment of the export, because later entries are not in the file.
const DAY = 86_400_000;
export const REMIND_AFTER = 14 * DAY;
export const LATER = 3 * DAY;

const time = (v) => (Number.isFinite(v) && v > 0 ? v : null);
const calendarDay = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };

/** "today", "yesterday", "12 days ago" (calendar days on this device). */
export function daysAgo(ms, nowMs) {
  const n = Math.max(0, calendarDay(nowMs) - calendarDay(ms));
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
}

export function createBackup({ store, now = () => Date.now() }) {
  const doc = store.doc('core', 'backup', { local: true });

  function state() {
    const s = doc.get(null) ?? {};
    return {
      last: time(s.last), importedAt: time(s.importedAt), snoozedAt: time(s.snoozedAt), retry: s.retry === true, keepAsked: s.keepAsked === true,
      pending: time(s.pending?.at) ? { at: s.pending.at, how: s.pending.how === 'share' ? 'share' : 'download' } : null,
    };
  }
  const save = (patch) => { doc.set({ ...state(), ...patch }); };

  /** Older than 14 days and new entries since. An import counts as a start too: the file it came from exists. */
  function due(s) {
    const from = Math.max(s.last ?? 0, s.importedAt ?? 0) || null;
    if (from !== null && now() - from <= REMIND_AFTER) return false;
    const { first, last } = store.dataSpan();
    if (first === null) return false;
    return now() - (from ?? first) > REMIND_AFTER && (from === null || last > from);
  }

  return {
    state,
    /** What to show: 'question' (is the file saved?), 'retry' (it is not), 'reminder' or null. */
    notice() {
      const s = state();
      if (s.pending) return 'question';
      const quiet = s.snoozedAt !== null && now() >= s.snoozedAt && now() - s.snoozedAt < LATER;
      if (quiet) return null;
      return s.retry ? 'retry' : due(s) ? 'reminder' : null;
    },
    /** "Last backup: 12 days ago" / "No backup yet" */
    label() {
      const { last } = state();
      return last === null ? 'No backup yet' : `Last backup: ${daysAgo(last, now())}`;
    },
    /** The whole data as text; at = the moment from which it counts. */
    create() {
      const at = now();
      return { at, text: JSON.stringify(store.exportAll(), null, 2) };
    },
    /** The file was shared or its download started. how: 'share' | 'download' */
    handedOver(at, how) { save({ pending: { at, how }, retry: false }); },
    confirm() {
      const s = state();
      if (s.pending) save({ last: Math.max(s.last ?? 0, s.pending.at), pending: null, retry: false, snoozedAt: null });
    },
    notYet() { save({ pending: null, retry: true, snoozedAt: null }); },
    later() { save({ snoozedAt: now(), retry: false }); },
    imported() { save({ importedAt: now(), snoozedAt: null }); },
    keepAsked() { save({ keepAsked: true }); },
  };
}

/**
 * Asks the browser not to delete the data when space gets short. Chrome and Safari decide silently, so they are asked at the
 * start, once there is data. Firefox shows a question: only after an export (userAction), once. A "no" changes nothing.
 */
export async function keepData({ store, backup, userAction = false, nav = globalThis.navigator }) {
  try {
    if (!nav?.storage?.persist || store.dataSpan().first === null) return;
    const asks = /Firefox\//.test(nav.userAgent ?? '');
    if (asks !== userAction || (asks && backup.state().keepAsked)) return;
    if (await nav.storage.persisted?.()) return;
    if (asks) backup.keepAsked();
    await nav.storage.persist();
  } catch { /* the app works the same without it */ }
}
