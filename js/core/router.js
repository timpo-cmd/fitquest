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

export function createRouter({ routes, defaultRoute, onChange, redirect = null }) {
  const resolve = () => {
    const { route, params, redirected } = followRedirects(parseHash(location.hash, defaultRoute), redirect, routes, defaultRoute);
    if (redirected) history.replaceState(null, '', '#/' + [route, ...params].map(encodeURIComponent).join('/'));
    onChange({ route, params });
  };
  window.addEventListener('hashchange', resolve);
  return {
    start: resolve,
    navigate(path, { replace = false } = {}) {
      const target = '#/' + String(path).replace(/^#?\/?/, '');
      if (replace) { history.replaceState(null, '', target); resolve(); }
      else if (location.hash === target) resolve();
      else location.hash = target;
    },
    current: () => parseHash(location.hash, defaultRoute),
  };
}
