// Ranks service: collects the real logged sets from training events and keeps the ranks current (no DOM).
// Owner: Rank Developer. Storage (namespace "ranks", both device-only and derived – rebuilt from training on boot):
//   doc ledger { sets: { '<workoutId>|<exerciseId>|<setIndex>': { workoutId, exerciseId, name, setIndex, reps, weightKg, date } } }
//   doc tiers  { '<exercise key>': '<tier id>' }  = tiers already announced with ranks.tier.changed (unranked = absent)
//   (key = exerciseKey(name), shared by all names of one exercise; the ledger keeps the raw exerciseId of training)
// One record per set slot: re-checking a set replaces it, unchecking / discarding / deleting removes it,
// so nothing is ever counted twice.
// Speed: the parsed ledger and the last view are kept in memory. Every read first compares what they were made from (stored text
// of the ledger, sex, bodyweight log), so a change without an event (backup import, another tab) is seen as well.
import { exerciseKey } from '../../core/exercises.js';
import { bodyweightLookup, localDay } from '../../core/profile.js';
import { computeRanks, tierIndex } from './logic.js';

const slotKey = (p) => `${p.workoutId}|${p.exerciseId}|${p.setIndex}`;

export function createRanks({ db, bus, profile }) {
  const ledgerDoc = db.doc('ledger', { local: true });
  const tiersDoc = db.doc('tiers', { local: true });
  const listeners = new Set();
  const gainListeners = new Set();
  const scores = () => new Map(view().exercises.filter((e) => e.score != null).map((e) => [e.exerciseId, e]));

  let book = null; // { sets, raw } = parsed ledger and the stored text it belongs to
  let unsaved = false; // backfilled sets that are only in memory until flush()
  let revision = 0; // +1 with every other state of the ledger
  function ledger() {
    if (unsaved) return book;
    const raw = ledgerDoc.raw();
    if (!book || book.raw !== raw) {
      const v = ledgerDoc.get(null);
      book = { sets: v && typeof v.sets === 'object' && v.sets ? v.sets : {}, raw };
      revision += 1;
    }
    return book;
  }
  function saveLedger() {
    ledgerDoc.set({ sets: book.sets });
    book.raw = ledgerDoc.raw();
    unsaved = false;
  }

  let cached = null; // { key, view }
  /** The current ranks (see computeRanks). Read only: the same object is handed out until something changes. */
  function view() {
    const { sets } = ledger();
    const sex = profile.get()?.sex ?? null;
    const log = profile.bodyweightLog();
    const key = `${revision}|${sex}|${log.map((e) => `${e.date}:${e.weightKg}`).join()}`;
    if (cached?.key !== key) {
      cached = { key, view: computeRanks({ sets: Object.values(sets), sex, bodyweightOn: bodyweightLookup(log), latestBodyweight: () => log.at(-1) ?? null }) };
    }
    return cached.view;
  }

  /** Tiers announced under a raw exerciseId (before the exercise library, or a name the library learned later) move to the
   *  shared key, the best one wins. Otherwise the update would look like a drop of one name and a rise of the other. */
  function rekeyTiers() {
    const old = tiersDoc.get({}) ?? {};
    const keys = new Map(Object.values(ledger().sets).filter((s) => s.name).map((s) => [s.exerciseId, exerciseKey(s.name)]));
    const next = {};
    for (const [id, tier] of Object.entries(old)) {
      const key = keys.get(id) ?? id;
      if (!next[key] || tierIndex(tier) > tierIndex(next[key])) next[key] = tier;
    }
    if (Object.keys(old).some((id) => (keys.get(id) ?? id) !== id)) tiersDoc.set(next);
  }
  rekeyTiers();

  /** Compares the current tiers with the announced ones, emits ranks.tier.changed for each difference.
   *  liveKey: exercise of the set just checked off; only its own rise, caused by this set, counts as live (rank-up screen). */
  function announce({ liveKey = null, before = null } = {}) {
    const announced = { ...tiersDoc.get({}) };
    const current = new Map(view().exercises.filter((e) => e.tier).map((e) => [e.exerciseId, e]));
    const ids = new Set([...Object.keys(announced), ...current.keys()]);
    const changes = [];
    for (const id of ids) {
      const e = current.get(id);
      const tier = e?.tier ?? 'unranked';
      const previousTier = announced[id] ?? 'unranked';
      if (tier === previousTier) continue;
      if (tier === 'unranked') delete announced[id]; else announced[id] = tier;
      changes.push({ exerciseId: id, exerciseName: e?.name ?? id, tier, previousTier, up: tierIndex(tier) > tierIndex(previousTier) });
    }
    const isLive = (id) => id === liveKey && (current.get(id)?.tierIndex ?? 0) > (before?.get(id)?.tierIndex ?? 0);
    if (!changes.length) return [];
    tiersDoc.set(announced);
    for (const c of changes) {
      bus.emit('ranks.tier.changed', c, { source: 'ranks' });
      for (const fn of [...listeners]) {
        // score before/after for the rank-up screen (listener only; the event payload stays as in the contract)
        const after = current.get(c.exerciseId)?.score ?? null;
        try { fn({ ...c, live: isLive(c.exerciseId), score: after, previousScore: before?.get(c.exerciseId)?.score ?? null }); } catch (err) { console.error('[ranks] listener failed', err); }
      }
    }
    return changes;
  }

  function editLedger(fn, { later = false } = {}) {
    fn(ledger().sets);
    revision += 1;
    if (!later) { saveLedger(); return; }
    // backfill: many events in a row, so save and compare the tiers once after the last one
    if (!unsaved) { unsaved = true; queueMicrotask(flush); }
  }
  function flush() {
    if (!unsaved) return [];
    saveLedger();
    return announce();
  }
  const dropWorkout = (sets, workoutId) => { for (const k of Object.keys(sets)) if (sets[k].workoutId === workoutId) delete sets[k]; };

  const handlers = {
    'training.set.logged': (env) => {
      const p = env.payload;
      const key = exerciseKey(p.exerciseName);
      if (!p.backfill) flush();
      const beforeAll = p.backfill ? null : scores();
      const before = gainListeners.size ? beforeAll?.get(key)?.score ?? null : null;
      editLedger((sets) => {
        sets[slotKey(p)] = {
          workoutId: p.workoutId, exerciseId: p.exerciseId, name: p.exerciseName, setIndex: p.setIndex,
          reps: p.reps, weightKg: p.weightKg, date: /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? '') ? p.date : localDay(new Date(env.ts)),
        };
      }, { later: !!p.backfill });
      if (p.backfill) return null;
      if (before !== null) {
        const now = scores().get(key);
        if (now && now.score > before && tierIndex(now.tier) === tierIndex(tiersDoc.get({})[key] ?? 'unranked')) {
          const gain = { exerciseId: now.exerciseId, exerciseName: now.name, tier: now.tier, score: now.score, gain: now.score - before,
            nextTier: now.nextTier, kgToNext: now.kgToNext };
          for (const fn of [...gainListeners]) { try { fn(gain); } catch (err) { console.error('[ranks] listener failed', err); } }
        }
      }
      return { liveKey: key, before: beforeAll };
    },
    'training.set.unlogged': (env) => { editLedger((sets) => { delete sets[slotKey(env.payload)]; }); return {}; },
    'training.workout.discarded': (env) => { editLedger((sets) => dropWorkout(sets, env.payload.workoutId)); return {}; },
    'training.workout.deleted': (env) => {
      const later = !!env.payload.backfill;
      editLedger((sets) => dropWorkout(sets, env.payload.workoutId), { later });
      return later ? null : {};
    },
    'profile.updated': () => ({}),
    'profile.bodyweight.logged': () => ({}),
    'profile.bodyweight.removed': () => ({}),
  };
  // a handler answers what announce() needs, or null when flush() does it later
  const offs = Object.entries(handlers).map(([type, fn]) => bus.on(type, (env) => { const a = fn(env); if (a) announce(a); }));

  /**
   * Ranked lifts whose strength score rose in a finished workout: [{ exerciseId, name, previousScore, score, previousTier, tier }],
   * biggest gain first, lifts without an earlier score (previousScore null) last. earlier = ids of the workouts before it.
   * Same calculation as view(), once without and once with the sets of the workout.
   */
  function gainsOf(workoutId, earlier) {
    const all = Object.values(ledger().sets);
    const keyOf = (s) => (s.name ? exerciseKey(s.name) : s.exerciseId);
    const own = all.filter((s) => s.workoutId === workoutId);
    const keys = new Set(own.map(keyOf));
    const before = all.filter((s) => earlier.has(s.workoutId) && keys.has(keyOf(s)));
    const log = profile.bodyweightLog();
    const ranksOf = (sets) => computeRanks({ sets, sex: profile.get()?.sex ?? null, bodyweightOn: bodyweightLookup(log), latestBodyweight: () => log.at(-1) ?? null }).exercises;
    const old = new Map(ranksOf(before).map((e) => [e.exerciseId, e]));
    return ranksOf([...before, ...own])
      .map((e) => ({ exerciseId: e.exerciseId, name: e.name, previousScore: old.get(e.exerciseId)?.score ?? null, score: e.score,
        previousTier: old.get(e.exerciseId)?.tier ?? 'unranked', tier: e.tier }))
      .filter((g) => g.score !== null && (g.previousScore === null || g.score > g.previousScore))
      .sort((a, b) => (a.previousScore === null) - (b.previousScore === null) || (b.score - b.previousScore) - (a.score - a.previousScore));
  }

  return {
    view,
    gainsOf,
    /** fn({ exerciseId, exerciseName, tier, previousTier, up, live }) for every tier change; live = caused by a set just checked off. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** fn({ exerciseId, exerciseName, tier, score, gain, nextTier, kgToNext }) when a set just checked off raised the
     *  strength score of a ranked lift within its tier (a tier change goes to onChange instead). */
    onStronger(fn) { gainListeners.add(fn); return () => gainListeners.delete(fn); },
    /** Re-check tiers without an event (e.g. after a backup import); emits what changed. */
    refresh: () => [...flush(), ...announce()],
    stop() { flush(); offs.forEach((off) => off()); listeners.clear(); gainListeners.clear(); },
  };
}
