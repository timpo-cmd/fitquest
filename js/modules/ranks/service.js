// Ranks service: collects the real logged sets from training events and keeps the ranks current (no DOM).
// Owner: Rank Developer. Storage (namespace "ranks", both device-only and derived – rebuilt from training on boot):
//   doc ledger { sets: { '<workoutId>|<exerciseId>|<setIndex>': { workoutId, exerciseId, name, setIndex, reps, weightKg, date } } }
//   doc tiers  { '<exerciseId>': '<tier id>' }  = tiers already announced with ranks.tier.changed (unranked = absent)
// One record per set slot: re-checking a set replaces it, unchecking / discarding / deleting removes it,
// so nothing is ever counted twice.
import { localDay } from '../../core/profile.js';
import { computeRanks, tierIndex } from './logic.js';

const slotKey = (p) => `${p.workoutId}|${p.exerciseId}|${p.setIndex}`;

export function createRanks({ db, bus, profile }) {
  const ledgerDoc = db.doc('ledger', { local: true });
  const tiersDoc = db.doc('tiers', { local: true });
  const listeners = new Set();
  const gainListeners = new Set();
  const scores = () => new Map(view().exercises.filter((e) => e.score != null).map((e) => [e.exerciseId, e]));

  const ledger = () => {
    const v = ledgerDoc.get(null);
    return v && typeof v.sets === 'object' && v.sets ? v : { sets: {} };
  };

  function view() {
    return computeRanks({
      sets: Object.values(ledger().sets),
      sex: profile.get()?.sex ?? null,
      bodyweightOn: (date) => profile.bodyweightOn(date),
      latestBodyweight: () => profile.latestBodyweight(),
    });
  }

  /** Compares the current tiers with the announced ones, emits ranks.tier.changed for each difference. */
  function announce({ live, before = null }) {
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
    if (!changes.length) return [];
    tiersDoc.set(announced);
    for (const c of changes) {
      bus.emit('ranks.tier.changed', c, { source: 'ranks' });
      for (const fn of [...listeners]) {
        // score before/after for the rank-up screen (listener only; the event payload stays as in the contract)
        const after = current.get(c.exerciseId)?.score ?? null;
        try { fn({ ...c, live, score: after, previousScore: before?.get(c.exerciseId)?.score ?? null }); } catch (err) { console.error('[ranks] listener failed', err); }
      }
    }
    return changes;
  }

  function editLedger(fn) {
    const l = ledger();
    fn(l.sets);
    ledgerDoc.set(l);
  }
  const dropWorkout = (sets, workoutId) => { for (const k of Object.keys(sets)) if (sets[k].workoutId === workoutId) delete sets[k]; };

  const handlers = {
    'training.set.logged': (env) => {
      const p = env.payload;
      const beforeAll = p.backfill ? null : scores();
      const before = gainListeners.size ? beforeAll?.get(p.exerciseId)?.score ?? null : null;
      editLedger((sets) => {
        sets[slotKey(p)] = {
          workoutId: p.workoutId, exerciseId: p.exerciseId, name: p.exerciseName, setIndex: p.setIndex,
          reps: p.reps, weightKg: p.weightKg, date: /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? '') ? p.date : localDay(new Date(env.ts)),
        };
      });
      if (before !== null) {
        const now = scores().get(p.exerciseId);
        if (now && now.score > before && tierIndex(now.tier) === tierIndex(tiersDoc.get({})[p.exerciseId] ?? 'unranked')) {
          const gain = { exerciseId: now.exerciseId, exerciseName: now.name, tier: now.tier, score: now.score, gain: now.score - before,
            nextTier: now.nextTier, kgToNext: now.kgToNext };
          for (const fn of [...gainListeners]) { try { fn(gain); } catch (err) { console.error('[ranks] listener failed', err); } }
        }
      }
      return { live: !p.backfill, before: beforeAll };
    },
    'training.set.unlogged': (env) => { editLedger((sets) => { delete sets[slotKey(env.payload)]; }); return { live: false }; },
    'training.workout.discarded': (env) => { editLedger((sets) => dropWorkout(sets, env.payload.workoutId)); return { live: false }; },
    'training.workout.deleted': (env) => { editLedger((sets) => dropWorkout(sets, env.payload.workoutId)); return { live: false }; },
    'profile.updated': () => ({ live: false }),
    'profile.bodyweight.logged': () => ({ live: false }),
    'profile.bodyweight.removed': () => ({ live: false }),
  };
  const offs = Object.entries(handlers).map(([type, fn]) => bus.on(type, (env) => announce(fn(env))));

  return {
    view,
    /** fn({ exerciseId, exerciseName, tier, previousTier, up, live }) for every tier change; live = caused by a set just checked off. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** fn({ exerciseId, exerciseName, tier, score, gain, nextTier, kgToNext }) when a set just checked off raised the
     *  strength score of a ranked lift within its tier (a tier change goes to onChange instead). */
    onStronger(fn) { gainListeners.add(fn); return () => gainListeners.delete(fn); },
    /** Re-check tiers without an event (e.g. after a backup import); emits what changed. */
    refresh: () => announce({ live: false }),
    stop() { offs.forEach((off) => off()); listeners.clear(); gainListeners.clear(); },
  };
}
