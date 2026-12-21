// FitQuest event bus. Owner: Architect.
// Modules never import each other; they talk only through these contract events (js/core/contract.js).
import { validateEvent, CONTRACT_VERSION } from './contract.js';
import { newId } from './storage.js';

const HISTORY_LIMIT = 500;

export function createBus({ store = null, now = () => Date.now(), onListenerError } = {}) {
  const handlers = new Map(); // type | '*' -> Set<fn>
  const logDoc = store ? store.doc('core', 'eventLog', { local: true }) : null;
  const stored = logDoc ? logDoc.get([]) : [];
  let history = Array.isArray(stored) ? stored : []; // a damaged log must not make every emit throw
  const reportError = onListenerError ?? ((err, env) => console.error(`[bus] listener for ${env.type} failed`, err));

  function on(type, fn) {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(fn);
    return () => handlers.get(type)?.delete(fn);
  }

  function once(type, fn) {
    const off = on(type, (e) => { off(); fn(e); });
    return off;
  }

  /** Validates, wraps in an envelope, records in history, then delivers. Throws on contract violations. */
  function emit(type, payload = {}, { source } = {}) {
    const errors = validateEvent(type, payload);
    if (errors.length) throw new TypeError(`Contract violation: ${errors.join('; ')}`);
    const env = { id: newId('evt'), type, v: CONTRACT_VERSION, ts: now(), source: source ?? type.split('.')[0], payload };
    history.push(env);
    if (history.length > HISTORY_LIMIT) history = history.slice(-HISTORY_LIMIT);
    // hundreds of backfilled events can come in a row at a start: they are stored together with the next other event
    // (the log is only a record: if the storage is full, the listeners still have to hear of what happened)
    if (logDoc && !payload.backfill) try { logDoc.set(history); } catch (err) { reportError(err, env); }
    for (const key of [type, '*']) {
      for (const fn of [...(handlers.get(key) ?? [])]) {
        try { fn(env); } catch (err) { reportError(err, env); }
      }
    }
    return env;
  }

  return {
    on,
    once,
    emit,
    /** Recent envelopes (newest last), optionally filtered by type. Persisted if a store was given. */
    history: (type) => (type ? history.filter((e) => e.type === type) : [...history]),
  };
}
