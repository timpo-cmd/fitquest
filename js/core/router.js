// FitQuest hash router. Owner: Architect.
// URL shape: #/<route>/<param1>/<param2>…  e.g. #/training/workout/w-123
// Modules navigate with ctx.navigate('training/workout/w-123'); they never touch location directly.

/** A hand-typed or cut-off URL like "#/training/%" must not stop the app: keep such a part as it is. */
function decode(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

export function parseHash(hash, defaultRoute) {
  const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(decode);
  return { route: parts[0] || defaultRoute, params: parts.slice(1) };
}

/**
 * Asks redirect({ route, params }) → 'path' | null (e.g. onboarding: 'profile/setup') until it answers null.
 * At most 3 hops, so two modules sending each other around cannot hang the app. Unknown routes → default.
 */
export function followRedirects(start, redirect, routes, defaultRoute) {
  const known = ({ route, params }) => (routes.includes(route) ? { route, params } : { route: defaultRoute, params: [] });
  let cur = known(start);
  let redirected = false;
  for (let hop = 0; hop < 3 && redirect; hop += 1) {
    const target = redirect(cur);
    if (!target) break;
    const next = known(parseHash('#/' + String(target).replace(/^#?\/?/, ''), defaultRoute));
    if (next.route === cur.route && next.params.join('/') === cur.params.join('/')) break;
    cur = next;
    redirected = true;
  }
  return { ...cur, redirected };
}

/**
 * Every history entry carries its number ({ fq: n } in history.state, kept over a reload). So back() knows whether there is a
 * FitQuest screen before this one, and going back (button or phone gesture) returns to the scroll position it was left at.
 * onChange({ route, params, scrollY }): scrollY = where to scroll to, 0 for a newly opened screen.
 */
export function createRouter({ routes, defaultRoute, onChange, redirect = null }) {
  const scrolls = new Map(); // entry number → scroll position when it was left (until the page is reloaded)
  let here = null; // number of the entry on screen
  let shown = null; // address on screen
  let leaving = false; // back() was called and the browser has not moved yet: a double tap goes back once
  if (history.scrollRestoration) history.scrollRestoration = 'manual';

  /** Numbers the current entry if it is new. Returns the scroll position to show it at. */
  function arrive() {
    leaving = false;
    if (here !== null) scrolls.set(here, window.scrollY);
    const known = history.state?.fq;
    const next = Number.isInteger(known) ? known : here === null ? 0 : here + 1;
    if (next !== known) {
      for (const n of [...scrolls.keys()]) if (n >= next) scrolls.delete(n); // entries this new one replaced
      history.replaceState({ fq: next }, '');
    }
    const returned = next !== here;
    here = next;
    return returned ? scrolls.get(next) ?? 0 : 0;
  }

  const resolve = () => {
    const scrollY = arrive();
    const { route, params, redirected } = followRedirects(parseHash(location.hash, defaultRoute), redirect, routes, defaultRoute);
    if (redirected) history.replaceState({ fq: here }, '', '#/' + [route, ...params].map(encodeURIComponent).join('/'));
    shown = location.hash;
    onChange({ route, params, scrollY });
  };
  window.addEventListener('hashchange', resolve);
  // the browser can bring back a frozen page as it was when it was left (e.g. a workout that is finished by now): draw it anew
  window.addEventListener('pageshow', (e) => { if (e.persisted) resolve(); });
  // back to an entry with the same address (a replaced one): no hashchange, only the number is another
  window.addEventListener('popstate', () => {
    if (location.hash === shown && Number.isInteger(history.state?.fq)) { here = history.state.fq; leaving = false; }
  });
  return {
    start: resolve,
    navigate(path, { replace = false } = {}) {
      const target = '#/' + String(path).replace(/^#?\/?/, '');
      if (replace) { history.replaceState({ fq: here ?? 0 }, '', target); resolve(); }
      else if (location.hash === target) resolve();
      else location.hash = target;
    },
    /** To the screen this one was opened from; without one (opened by a direct link) to `fallback`. */
    back(fallback = defaultRoute) {
      if (!here) { this.navigate(fallback, { replace: true }); return; }
      if (leaving) return;
      leaving = true;
      history.back();
    },
    current: () => parseHash(location.hash, defaultRoute),
    /** Draws the current screen again where it is (new data from another device). */
    refresh() {
      const { route, params } = followRedirects(parseHash(location.hash, defaultRoute), redirect, routes, defaultRoute);
      onChange({ route, params, scrollY: window.scrollY });
    },
  };
}
