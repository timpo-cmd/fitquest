// Training data operations + event emission (no DOM). Owner: Rank Developer (was Training Developer).
// Storage (namespace "training"): collections `plans`, `workouts` (finished); docs `activeWorkout`, `announced` (device-local).
// Records are calculated from the workout history when they are shown (records, activeRecords), so deleting an old set corrects
// them everywhere. The `prs` stored in a finished workout are only kept for older versions of the app and are not shown.

import { matchExercise, weightStep } from '../../core/exercises.js';
import { newId } from '../../core/storage.js';
import { todayKey } from '../../core/ui.js';
import { detectPRs, exerciseIdFor, keyOf, previousSets, recordsByWorkout, sessionsOf, strengthRecords, validatePlan, volumeOf } from './logic.js';
import { suggestSets } from './suggest.js';

/** What a finished workout consists of; a changed value means its sets have to be announced again. */
const signatureOf = (w) => (w.exercises ?? [])
  .flatMap((e) => (e.sets ?? []).map((s) => `${e.exerciseId}|${s.setIndex}|${s.reps}|${s.weightKg}`)).join(';');

/** The PRs of a finished workout's sets, replayed against the workouts before it. baseOf(ex): see baseKg in detectPRs. */
const recordPRs = (earlier, exercises, baseOf) => exercises.flatMap((ex) => {
  const history = sessionsOf(earlier, keyOf(ex)).map((s) => s.sets);
  const baseKg = baseOf(ex);
  const current = [];
  return ex.sets.flatMap((set) => {
    const found = detectPRs({ history, current, set, baseKg }).map((pr) => ({ exerciseId: ex.exerciseId, exerciseName: ex.name, ...pr }));
    current.push(set);
    return found;
  });
});

/** bodyweightOn(date) → { weightKg } | null (ctx.profile): pull-ups and dips lift the bodyweight plus the logged weight. */
export function createTraining({ db, bus, now = () => Date.now(), bodyweightOn = () => null }) {
  const plansCol = db.collection('plans');
  const workoutsCol = db.collection('workouts');
  const activeDoc = db.doc('activeWorkout', { local: true });
  // Finished workouts this device has announced with set events: { [workoutId]: signature }. See reconcile().
  const announcedDoc = db.doc('announced', { local: true });
  const markAnnounced = (id, on) => announcedDoc.update((m) => {
    const next = { ...(m && typeof m === 'object' ? m : {}) };
    if (on === false) delete next[id]; else next[id] = on;
    return next;
  }, {});

  /** Bodyweight that counts into the 1RM of this exercise on a day (0 for all others, or when it is not known). */
  const baseKg = (name, date) => (matchExercise(name)?.load === 'bodyweight' ? bodyweightOn(date)?.weightKg ?? 0 : 0);

  const plans = () => plansCol.all();
  const workouts = () => workoutsCol.all().sort((a, b) => b.startedAt - a.startedAt); // newest first
  const active = () => activeDoc.get(null);

  function mutate(fn) {
    const a = active();
    if (!a) throw new Error('No workout is running.');
    const result = fn(a);
    activeDoc.set(a);
    return result;
  }
  function slot(a, exIndex, setIndex) {
    const ex = a.exercises[exIndex];
    const set = ex?.sets[setIndex];
    if (!set) throw new Error('This set does not exist.');
    return { ex, set };
  }
  const links = (w) => ({ ...(w.planId ? { planId: w.planId } : {}), ...(w.dayId ? { dayId: w.dayId } : {}) });

  /** PRs of the done sets of the running workout, replayed in the order they were checked off. */
  function activePRs(a = active()) {
    if (!a) return [];
    const finished = workoutsCol.all();
    return a.exercises.flatMap((ex) => {
      const history = sessionsOf(finished, keyOf(ex)).map((s) => s.sets);
      const base = baseKg(ex.name, todayKey(new Date(a.startedAt)));
      const current = [];
      const prs = [];
      for (const set of ex.sets.filter((s) => s.done).sort((x, y) => x.doneAt - y.doneAt)) {
        for (const pr of detectPRs({ history, current, set, baseKg: base })) {
          prs.push({ exerciseId: ex.exerciseId, exerciseName: ex.name, setIndex: ex.sets.indexOf(set), ...pr });
        }
        current.push(set);
      }
      return prs;
    });
  }

  /** The strength records the checked sets of the running workout hold right now, with the slot of the set: what the summary will show. */
  function activeRecords() {
    const a = active();
    if (!a) return [];
    const finished = workoutsCol.all();
    const date = todayKey(new Date(a.startedAt));
    return a.exercises.flatMap((ex) => {
      const done = ex.sets.filter((s) => s.done);
      return strengthRecords({ past: sessionsOf(finished, keyOf(ex)).flatMap((s) => s.sets), sets: done, baseKg: baseKg(ex.name, date) })
        .map(({ index, ...r }) => ({ exerciseId: ex.exerciseId, exerciseName: ex.name, setIndex: ex.sets.indexOf(done[index]), ...r }));
    });
  }
  /** Map workout id → its strength records, in slot order of the sets. */
  const records = () => recordsByWorkout(workoutsCol.all(), (ex, w) => baseKg(ex.name, w.date));

  /** An open set still shows what the app filled in: the user has neither typed into it nor picked "Previous". */
  function untouched(a, ex, set, i) {
    if (set.done || set.typed) return false;
    if (a.tracksTyped || set.carried) return true;
    const ref = ex.previous[i] ?? ex.previous.at(-1); // started before this version: compare with what was filled in
    return (set.weightKg ?? null) === (ref?.weightKg ?? null) && set.reps === (ref?.reps ?? ex.targetReps);
  }

  /**
   * What to lift today in an exercise of the running workout, or null: { sets, last, reason, date }.
   * Based on the last workouts with the same target: one whose plan day asks for other reps (heavy and light day) is
   * skipped. date = day of that workout if it is not the one in the "Previous" column.
   */
  function suggestion(exIndex, units = 'kg') {
    const a = active();
    const ex = a?.exercises[exIndex];
    if (!ex) return null;
    const key = keyOf(ex);
    const all = sessionsOf(workoutsCol.all(), key);
    const sameTarget = all.filter(({ workout: w }) => {
      if (w.planId === a.planId && w.dayId === a.dayId) return true;
      const planned = plansCol.get(w.planId)?.days.find((d) => d.id === w.dayId)?.exercises.find((e) => keyOf(e) === key);
      return !planned || (planned.reps === ex.targetReps && (planned.repsMax ?? null) === (ex.targetRepsMax ?? null));
    });
    const found = suggestSets({
      sessions: sameTarget.map((s) => s.sets), targetSets: ex.targetSets, reps: ex.targetReps, repsMax: ex.targetRepsMax ?? null,
      load: matchExercise(ex.name)?.load ?? null, step: { size: weightStep(ex.name, units), units },
    });
    const base = sameTarget.at(-1)?.workout;
    return found && { ...found, date: base.id === all.at(-1).workout.id ? null : base.date };
  }

  const prKey = (a, pr) => {
    const ex = a.exercises.find((e) => e.exerciseId === pr.exerciseId);
    return `${pr.exerciseId}:${pr.kind}${pr.kind === 'reps' ? `:${ex.sets[pr.setIndex]?.weightKg}` : ''}`;
  };

  /**
   * PRs already announced in this workout, as [{ key, value, exerciseId, setIndex }].
   * Older saved workouts only had { key: value }: treat their current PRs as announced.
   */
  function prLog(a) {
    if (!Array.isArray(a.prLog)) {
      a.prLog = activePRs(a).map((p) => ({ key: prKey(a, p), value: p.value, exerciseId: p.exerciseId, setIndex: p.setIndex }));
    }
    return a.prLog;
  }

  /** PR events for records of checked sets that were not announced yet (or only with a lower value). */
  function unannouncedPRs(a) {
    const log = prLog(a);
    const events = [];
    for (const pr of activePRs(a)) {
      const key = prKey(a, pr);
      if (log.some((e) => e.key === key && e.value >= pr.value)) continue;
      log.push({ key, value: pr.value, exerciseId: pr.exerciseId, setIndex: pr.setIndex });
      events.push(['training.pr.set', { ...pr, workoutId: a.workoutId }]);
    }
    return events;
  }

  function deleteWorkout(id) {
    const removed = workoutsCol.remove(id);
    if (removed) {
      markAnnounced(id, false);
      bus.emit('training.workout.deleted', { workoutId: id });
    }
    return removed;
  }

  return {
    plans,
    workouts,
    active,
    activePRs,
    activeRecords,
    records,
    suggestion,
    baseKg,
    /** Names of all exercises in plans and history (for the search: own exercises are found again). */
    exerciseNames: () => [...plansCol.all().flatMap((p) => p.days), ...workoutsCol.all()].flatMap((x) => x.exercises.map((e) => e.name)),
    plan: (id) => plansCol.get(id),
    workout: (id) => workoutsCol.get(id),

    savePlan(draft) {
      const errors = validatePlan(draft);
      if (errors.length) throw new Error(errors[0]);
      const rec = plansCol.put({
        ...draft,
        name: draft.name.trim(),
        days: draft.days.map((d) => ({
          id: d.id ?? newId('day'),
          name: d.name.trim(),
          exercises: d.exercises.map((e) => ({
            exerciseId: exerciseIdFor(e.name), name: e.name.trim(), sets: e.sets, reps: e.reps,
            ...(e.repsMax > e.reps ? { repsMax: e.repsMax } : {}), restSec: e.restSec,
          })),
        })),
      });
      bus.emit('training.plan.saved', { planId: rec.id, name: rec.name, dayCount: rec.days.length });
      return rec;
    },
    deletePlan: (id) => plansCol.remove(id),
    deleteWorkout,

    /** Removes one set of a finished workout; the last set takes the workout with it. */
    deleteSet(workoutId, exerciseId, setIndex) {
      const w = workoutsCol.get(workoutId);
      const target = w?.exercises.find((e) => e.exerciseId === exerciseId);
      if (!target?.sets.some((s) => s.setIndex === setIndex)) return false;
      const exercises = w.exercises
        .map((e) => (e === target ? { ...e, sets: e.sets.filter((s) => s.setIndex !== setIndex) } : e))
        .filter((e) => e.sets.length);
      if (!exercises.length) return deleteWorkout(workoutId);
      const sets = exercises.flatMap((e) => e.sets);
      const prs = recordPRs(workoutsCol.all().filter((x) => x.startedAt < w.startedAt), exercises, (e) => baseKg(e.name, w.date));
      const record = workoutsCol.put({ ...w, exercises, setCount: sets.length, volumeKg: volumeOf(sets), prs });
      markAnnounced(workoutId, signatureOf(record));
      bus.emit('training.set.unlogged', { workoutId, exerciseId, setIndex });
      return true;
    },

    /**
     * Boot-time catch-up (called on app.ready): finished workouts that never went through this device's live
     * events (logged before the ranks module existed, or brought in or changed by a backup import) are announced as
     * training.set.logged with the extra fields `backfill: true` and `date`; announced workouts that vanished
     * without an event (import) get a training.workout.deleted (also with `backfill: true`). Listeners key sets by slot, so a repeat is harmless.
     */
    reconcile() {
      const known = { ...announcedDoc.get({}) };
      const live = workoutsCol.all();
      const events = [];
      for (const w of live) {
        const signature = signatureOf(w);
        const seen = known[w.id];
        if (seen === signature) continue;
        if (seen === true) { known[w.id] = signature; continue; } // noted by an earlier version
        // changed without an event (backup import): take it back, then announce it again
        if (seen !== undefined) events.push(['training.workout.deleted', { workoutId: w.id, backfill: true }]);
        for (const ex of w.exercises ?? []) {
          for (const set of ex.sets ?? []) {
            if (!Number.isInteger(set.setIndex) || !Number.isInteger(set.reps) || !Number.isFinite(set.weightKg)) continue;
            events.push(['training.set.logged', {
              workoutId: w.id, exerciseId: ex.exerciseId, exerciseName: ex.name, setIndex: set.setIndex,
              reps: set.reps, weightKg: set.weightKg, date: w.date ?? todayKey(new Date(w.startedAt)), backfill: true,
            }]);
          }
        }
        known[w.id] = signature;
      }
      const liveIds = new Set(live.map((w) => w.id));
      for (const id of Object.keys(known)) {
        if (liveIds.has(id)) continue;
        delete known[id];
        events.push(['training.workout.deleted', { workoutId: id, backfill: true }]);
      }
      for (const [type, payload] of events) bus.emit(type, payload);
      announcedDoc.set(known); // only now: if the app is closed half way, the next start announces them again
      return events.length;
    },

    startWorkout(planId, dayId) {
      if (active()) throw new Error('A workout is already running.');
      const plan = plansCol.get(planId);
      const day = plan?.days.find((d) => d.id === dayId);
      if (!day) throw new Error('This plan day no longer exists.');
      const finished = workoutsCol.all();
      const a = {
        workoutId: newId('w'), planId, dayId, planName: plan.name, dayName: day.name, startedAt: now(),
        restEndsAt: null, restTotalSec: 0, loggedSlots: [], prLog: [], tracksTyped: true,
        exercises: day.exercises.map((e) => {
          const previous = previousSets(finished, keyOf(e));
          return {
            exerciseId: e.exerciseId, name: e.name, restSec: e.restSec, targetSets: e.sets, targetReps: e.reps,
            ...(e.repsMax ? { targetRepsMax: e.repsMax } : {}), previous,
            sets: Array.from({ length: e.sets }, (_, i) => {
              const ref = previous[i] ?? previous.at(-1);
              return { reps: ref?.reps ?? e.reps, weightKg: ref?.weightKg ?? null, done: false };
            }),
          };
        }),
      };
      activeDoc.set(a);
      bus.emit('training.workout.started', { workoutId: a.workoutId, ...links(a), startedAt: a.startedAt });
      return a;
    },

    /** Remember typed values of an open set, so they survive a reload (and are never replaced by a suggestion). */
    setDraft(exIndex, setIndex, { weightKg, reps }) {
      mutate((a) => {
        const { set } = slot(a, exIndex, setIndex);
        if (set.done) return;
        // a typed weight is the user's own: it no longer follows the sets above (see logSet)
        if (Math.abs((weightKg ?? -1) - (set.weightKg ?? -1)) > 0.01) delete set.carried;
        Object.assign(set, { weightKg, reps });
        if (weightKg == null && reps == null) delete set.typed; else set.typed = true;
      });
    },

    /** Would applySuggestion change anything? */
    canApply(exIndex, sets) {
      const a = active();
      const ex = a?.exercises[exIndex];
      return !!ex && ex.sets.some((set, i) => {
        const to = sets[i] ?? sets.at(-1);
        return untouched(a, ex, set, i) && (set.weightKg !== to.weightKg || set.reps !== to.reps);
      });
    },

    /** Fills suggested values into the open sets the user has not typed into. Returns how many were filled. */
    applySuggestion(exIndex, sets) {
      return mutate((a) => {
        const ex = a.exercises[exIndex];
        const open = ex.sets.filter((set, i) => untouched(a, ex, set, i));
        for (const set of open) {
          const { weightKg, reps } = sets[ex.sets.indexOf(set)] ?? sets.at(-1);
          Object.assign(set, { weightKg, reps });
          delete set.carried;
        }
        return open.length;
      });
    },

    /** Takes back a "+ Set": only an unchecked last set, so the slot numbers of checked sets stay. */
    removeSet(exIndex) {
      mutate((a) => {
        const sets = a.exercises[exIndex].sets;
        if (sets.length < 2 || sets.at(-1).done) throw new Error('Only an unchecked last set can be removed.');
        sets.pop();
      });
    },

    addSet(exIndex) {
      mutate((a) => {
        const sets = a.exercises[exIndex].sets;
        const last = sets.at(-1);
        sets.push({ reps: last.reps, weightKg: last.weightKg, done: false });
      });
    },

    /** Check a set off: stores it, starts the rest timer and emits set.logged, then any pr.set. */
    logSet(exIndex, setIndex, { weightKg, reps }) {
      if (!Number.isInteger(reps) || reps < 1) throw new Error('Reps must be a whole number of at least 1.');
      if (!Number.isFinite(weightKg) || weightKg < 0) throw new Error('Weight must be 0 or more.');
      const events = [];
      const result = mutate((a) => {
        const { ex, set } = slot(a, exIndex, setIndex);
        if (set.done) return { prs: [] };
        Object.assign(set, { weightKg, reps, done: true, doneAt: now() });
        delete set.carried;
        // the following sets without an own weight take this one over (and a later correction of it)
        if (weightKg > 0) {
          for (const next of ex.sets.slice(setIndex + 1)) {
            if (!next.done && (next.weightKg == null || next.carried)) Object.assign(next, { weightKg, carried: true });
          }
        }
        a.restTotalSec = ex.restSec;
        a.restEndsAt = ex.restSec > 0 ? now() + ex.restSec * 1000 : null;

        // Each slot is announced once per workout, even if unchecked and checked again.
        const key = `${ex.exerciseId}:${setIndex}`;
        if (!a.loggedSlots.includes(key)) {
          a.loggedSlots.push(key);
          events.push(['training.set.logged', {
            workoutId: a.workoutId, exerciseId: ex.exerciseId, exerciseName: ex.name, setIndex, reps, weightKg,
          }]);
        }
        events.push(...unannouncedPRs(a));
        return { prs: activePRs(a).filter((p) => p.exerciseId === ex.exerciseId && p.setIndex === setIndex) };
      });
      // emit after saving, so listeners and a reload see the same state
      for (const [type, payload] of events) bus.emit(type, payload);
      return result;
    },

    /**
     * Uncheck a set: emits set.unlogged, so its set and PR rewards are taken back, also a PR credited to
     * another set that only held with this one (volume, reps). A record that the unchecked set had been
     * hiding (e.g. a typo of 800 kg) is announced now; a re-check counts afresh.
     */
    unlogSet(exIndex, setIndex) {
      const events = [];
      mutate((a) => {
        const { ex, set } = slot(a, exIndex, setIndex);
        if (!set.done) return;
        const announced = prLog(a); // read before unchecking: old saved workouts derive it from the done sets
        Object.assign(set, { done: false, doneAt: null });
        a.restEndsAt = null;
        const key = `${ex.exerciseId}:${setIndex}`;
        a.loggedSlots = a.loggedSlots.filter((k) => k !== key);
        const held = new Set(activePRs(a).filter((p) => p.exerciseId === ex.exerciseId).map((p) => p.kind));
        const kindOf = (e) => e.key.split(':')[1];
        const others = announced.filter((e) => e.exerciseId === ex.exerciseId && e.setIndex !== setIndex);
        const revokedPrKinds = [...new Set(others.map(kindOf))].filter((kind) => !held.has(kind));
        a.prLog = announced.filter((e) => e.exerciseId !== ex.exerciseId
          || (e.setIndex !== setIndex && held.has(kindOf(e))));
        events.push(['training.set.unlogged', {
          workoutId: a.workoutId, exerciseId: ex.exerciseId, setIndex, ...(revokedPrKinds.length ? { revokedPrKinds } : {}),
        }]);
        events.push(...unannouncedPRs(a));
      });
      for (const [type, payload] of events) bus.emit(type, payload);
    },

    adjustRest(deltaSec) {
      mutate((a) => {
        if (!a.restEndsAt) return;
        a.restEndsAt += deltaSec * 1000;
        a.restTotalSec = Math.max(0, a.restTotalSec + deltaSec);
        if (a.restEndsAt <= now()) a.restEndsAt = null;
      });
    },
    clearRest() { mutate((a) => { a.restEndsAt = null; }); },

    finishWorkout() {
      const a = active();
      if (!a) throw new Error('No workout is running.');
      const exercises = a.exercises
        .map((ex) => ({
          exerciseId: ex.exerciseId,
          name: ex.name,
          sets: ex.sets.flatMap((s, setIndex) => (s.done ? [{ setIndex, reps: s.reps, weightKg: s.weightKg }] : [])),
        }))
        .filter((ex) => ex.sets.length);
      if (!exercises.length) throw new Error('Check off at least one set first.');
      const sets = exercises.flatMap((e) => e.sets);
      const finishedAt = now();
      const record = workoutsCol.put({
        id: a.workoutId, ...links(a), planName: a.planName, dayName: a.dayName,
        startedAt: a.startedAt, finishedAt, date: todayKey(new Date(a.startedAt)),
        durationSec: Math.max(0, Math.round((finishedAt - a.startedAt) / 1000)),
        setCount: sets.length, volumeKg: volumeOf(sets), exercises,
        prs: activePRs(a).map(({ setIndex: _slot, ...pr }) => pr),
      });
      activeDoc.set(null);
      markAnnounced(record.id, signatureOf(record)); // its sets went out live with set.logged
      bus.emit('training.workout.finished', {
        workoutId: record.id, ...links(record), startedAt: record.startedAt, finishedAt,
        durationSec: record.durationSec, exerciseCount: exercises.length, setCount: record.setCount, volumeKg: record.volumeKg,
      });
      return record;
    },

    discardWorkout() {
      const a = active();
      activeDoc.set(null);
      if (a) bus.emit('training.workout.discarded', { workoutId: a.workoutId });
    },
  };
}
