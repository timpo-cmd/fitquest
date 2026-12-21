// Handing a file to the user: share menu or download. Owner: Architect. Used by the backup (backup-view.js) and the rank card.
// The app never learns whether a file was really stored; it only knows whether the hand-over worked.

const nav = () => globalThis.navigator ?? {};
const isIos = () => /iPhone|iPad|iPod/.test(nav().userAgent ?? '') || (/Mac/.test(nav().platform ?? '') && nav().maxTouchPoints > 1); // iPads say "Mac"

/** Phone or tablet: there the share menu is the usual way to save a file. */
export const isMobile = () => /Android/.test(nav().userAgent ?? '') || isIos();

/** Opened from the Home Screen of an iPhone or iPad: downloads can do nothing there, without any error. */
export const isIosApp = () => isIos() && (nav().standalone === true || !!globalThis.matchMedia?.('(display-mode: standalone)').matches);

/** true = the browser offers to share this file. It may still refuse later: Chrome says yes to .json here and rejects it in share(). */
export function canShare(file) {
  try { return typeof nav().share === 'function' && nav().canShare?.({ files: [file] }) === true; } catch { return false; }
}

/**
 * Opens the share menu; must be called directly in a tap. Resolves to 'shared', 'cancelled' (closed by the user) or
 * 'refused' (the browser does not share this file). Files only: with a title or text iPhones save a second file.
 */
export async function share(file) {
  try { await nav().share({ files: [file] }); return 'shared'; }
  catch (err) { return err?.name === 'AbortError' ? 'cancelled' : 'refused'; }
}

/** Starts a normal download; throws if the browser cannot even start it. */
export function download(file) {
  const a = document.createElement('a');
  a.setAttribute('href', URL.createObjectURL(file));
  a.setAttribute('download', file.name);
  document.body.append(a);
  try { a.click(); } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.getAttribute('href')), 60_000); // phones may ask first where to store it
  }
}
