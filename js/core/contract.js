// FitQuest event + data contract (single source of truth, mirrored in docs/CONTRACT.md).
// Owner: Architect. Changes only via BRETT.md agreement; bump CONTRACT_VERSION when a field changes.
//
// Field type syntax:
//   'string' | 'number' (finite) | 'int' (integer >= 0) | 'date' (YYYY-MM-DD local day)
//   'ts' (epoch ms) | 'bool' | 'enum:a|b|c' | 'array' | 'object'
//   suffix '?' = optional (may be missing or null)

export const CONTRACT_VERSION = 2; // 2: the gamification.* events are gone

export const MEAL_GROUPS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MACROS = ['calories', 'protein', 'carbs', 'fat'];
export const PR_KINDS = ['weight', 'reps', 'e1rm', 'volume'];
// Shared profile (js/core/profile.js, storage namespace "profile").
export const SEXES = ['female', 'male'];
export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'athlete'];
export const BODY_GOALS = ['cut', 'maintain', 'bulk'];

export const EVENTS = {
  // ---- app (core shell) ----
  'app.ready':            { owner: 'app', fields: { version: 'string' } },
  'app.route.changed':    { owner: 'app', fields: { route: 'string', params: 'array?' } },
  'app.settings.changed': { owner: 'app', fields: { reducedMotion: 'bool', units: 'enum:kg|lb' } },
  'app.data.changed':     { owner: 'app', fields: { source: 'enum:sync', modules: 'array' } }, // data of another device was merged

  // ---- nutrition ----
  'nutrition.goals.updated': { owner: 'nutrition', fields: {
    calories: 'number', protein: 'number', carbs: 'number', fat: 'number', source: 'enum:manual|profile?' } },
  'nutrition.meal.logged': { owner: 'nutrition', fields: {
    entryId: 'string', date: 'date', mealGroup: 'enum:breakfast|lunch|dinner|snack', name: 'string',
    calories: 'number', protein: 'number', carbs: 'number', fat: 'number',
    foodId: 'string?', servings: 'number?', viaQuickAdd: 'bool?',
    viaPhoto: 'bool?' } },
  'nutrition.meal.removed': { owner: 'nutrition', fields: { entryId: 'string', date: 'date' } },
  'nutrition.goal.reached': { owner: 'nutrition', fields: {
    date: 'date', macro: 'enum:calories|protein|carbs|fat', value: 'number', goal: 'number' } },
  'nutrition.day.closed': { owner: 'nutrition', fields: {
    date: 'date', calories: 'number', protein: 'number', carbs: 'number', fat: 'number',
    goalsMet: 'array' } },

  // ---- profile (emitted by js/core/profile.js on behalf of the profile module) ----
  'profile.updated': { owner: 'profile', fields: {
    sex: 'enum:female|male', heightCm: 'number', activity: 'enum:sedentary|light|moderate|active|athlete',
    goal: 'enum:cut|maintain|bulk', weeklyPaceKg: 'number', age: 'int?', birthDate: 'date?', weightKg: 'number?',
    name: 'string?' } },
  'profile.bodyweight.logged': { owner: 'profile', fields: {
    entryId: 'string', date: 'date', weightKg: 'number', source: 'string?' } },
  'profile.bodyweight.removed': { owner: 'profile', fields: { entryId: 'string', date: 'date' } },

  // ---- training ----
  'training.plan.saved': { owner: 'training', fields: { planId: 'string', name: 'string', dayCount: 'int' } },
  'training.workout.started': { owner: 'training', fields: {
    workoutId: 'string', planId: 'string?', dayId: 'string?', startedAt: 'ts' } },
  'training.set.logged': { owner: 'training', fields: {
    workoutId: 'string', exerciseId: 'string', exerciseName: 'string', setIndex: 'int',
    reps: 'int', weightKg: 'number' } },
  'training.set.unlogged': { owner: 'training', fields: {
    workoutId: 'string', exerciseId: 'string', setIndex: 'int', revokedPrKinds: 'array?' } },
  'training.workout.finished': { owner: 'training', fields: {
    workoutId: 'string', planId: 'string?', dayId: 'string?', startedAt: 'ts', finishedAt: 'ts',
    durationSec: 'int', exerciseCount: 'int', setCount: 'int', volumeKg: 'number' } },
  'training.workout.discarded': { owner: 'training', fields: { workoutId: 'string' } },
  'training.workout.deleted': { owner: 'training', fields: { workoutId: 'string' } },
  'training.pr.set': { owner: 'training', fields: {
    exerciseId: 'string', exerciseName: 'string', kind: 'enum:weight|reps|e1rm|volume',
    value: 'number', previous: 'number?', unit: 'enum:kg|reps', workoutId: 'string', setIndex: 'int?' } },

  // ---- ranks (strength rank per exercise; replaces gamification) ----
  'ranks.tier.changed': { owner: 'ranks', fields: {
    exerciseId: 'string', exerciseName: 'string', tier: 'string', previousTier: 'string?', up: 'bool' } },
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function checkType(spec, value) {
  if (spec.startsWith('enum:')) return spec.slice(5).split('|').includes(value);
  switch (spec) {
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'int': return Number.isInteger(value) && value >= 0;
    case 'ts': return Number.isInteger(value) && value > 0;
    case 'date': return typeof value === 'string' && DATE_RE.test(value);
    case 'bool': return typeof value === 'boolean';
    case 'array': return Array.isArray(value);
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    default: return false;
  }
}

/** Returns a list of human-readable problems; empty list = valid. Extra fields are allowed. */
export function validateEvent(type, payload) {
  const def = EVENTS[type];
  if (!def) return [`unknown event type "${type}"`];
  if (payload === null || typeof payload !== 'object') return [`${type}: payload must be an object`];
  const errors = [];
  for (const [field, rawSpec] of Object.entries(def.fields)) {
    const optional = rawSpec.endsWith('?');
    const spec = optional ? rawSpec.slice(0, -1) : rawSpec;
    const value = payload[field];
    if (value === undefined || value === null) {
      if (!optional) errors.push(`${type}: missing "${field}" (${spec})`);
      continue;
    }
    if (!checkType(spec, value)) errors.push(`${type}: "${field}" must be ${spec}, got ${JSON.stringify(value)}`);
  }
  return errors;
}
