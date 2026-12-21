// Profile: form parsing, first-start flow in the real app, editing, bodyweight log. Owner: Onboarding Developer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { parseForm, toDisplayWeight } from '../js/modules/profile/logic.js';

const filled = { name: ' Lena ', sex: 'female', age: '29', birthDate: '', heightCm: '168', weight: '64', activity: 'moderate', goal: 'cut', pace: 0.5 };

// ---------- form -> data ----------
test('parseForm builds the profile patch and the weight in kg', () => {
  const r = parseForm(filled, { units: 'kg' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.weightKg, 64);
  assert.deepEqual(r.patch, { name: 'Lena', sex: 'female', age: 29, birthDate: null, heightCm: 168, activity: 'moderate', goal: 'cut', weeklyPaceKg: 0.5 });
});

test('parseForm: birth date wins over age, maintain has no pace, lb is converted', () => {
  const r = parseForm({ ...filled, birthDate: '1997-03-01', goal: 'maintain', weight: '176.4' }, { units: 'lb' });
  assert.equal(r.patch.birthDate, '1997-03-01');
  assert.ok(!('age' in r.patch));
  assert.equal(r.patch.weeklyPaceKg, 0);
  assert.equal(r.weightKg, 80.01, 'lb are kept to 0.01 kg');
  assert.equal(toDisplayWeight(r.weightKg, 'lb'), 176.4);
  assert.equal(toDisplayWeight(80, 'lb'), 176.4);
});

test('parseForm reports what is missing or out of range in the user\'s unit', () => {
  const empty = parseForm({ name: '', sex: '', age: '', birthDate: '', heightCm: '', weight: '', activity: 'light', goal: 'maintain', pace: 0 }, { units: 'kg' });
  for (const word of ['sex', 'age', 'height', 'weight']) assert.ok(empty.errors.some((e) => e.toLowerCase().includes(word)), word);
  assert.match(parseForm({ ...filled, weight: '9' }, { units: 'lb' }).errors.join(' '), /lb/);
  assert.ok(empty.errors.includes('Choose your sex.'), 'plain sentences, not field rules');
  assert.ok(parseForm({ ...filled, age: '29.5' }, { units: 'kg' }).errors.length);
});

// ---------- the real app, from the first start ----------
const document = installDom();
let onHashChange = null;
globalThis.window.addEventListener = (kind, fn) => { if (kind === 'hashchange') onHashChange = fn; };
await import('../js/app.js');
const { store, profile } = globalThis.window.__fitquest;
const screen = () => document.getElementById('screen');
const sheets = () => document.getElementById('sheets');
const goals = () => store.doc('nutrition', 'goals').get(null);
const go = async (hash) => { globalThis.location.hash = hash; onHashChange(); };
const press = (label, root = screen()) => {
  const b = byText(root, 'button', label);
  assert.ok(b, `button "${label}"`);
  return b.click();
};
const fill = (label, value) => {
  const el = fieldInput(screen(), label);
  assert.ok(el, `field "${label}"`);
  return type(el, value);
};

test('first start shows the profile setup, whatever screen is asked for', async () => {
  assert.ok(screen().querySelector('.screen--profile'));
  await go('#/training');
  assert.ok(screen().querySelector('.screen--profile'));
});

test('an incomplete form saves nothing and says why', async () => {
  await press('Save and start');
  assert.equal(profile.get(), null);
  assert.equal(profile.latestBodyweight(), null);
  assert.equal(goals(), null);
  assert.match(screen().querySelector('.profile-errors').textContent, /sex/i);
  await fill('Height (cm)', '1');
  assert.equal(screen().querySelector('.profile-errors').textContent, '', 'gone as soon as the user corrects something');
});

test('typed values survive leaving the screen and switching the weight unit', async () => {
  await fill('Name (optional)', 'Lena');
  await press('Female');
  await fill('Weight (kg)', '64');
  await go('#/nutrition'); // redirected back to the setup
  assert.equal(fieldInput(screen(), 'Name (optional)').value, 'Lena');
  await document.getElementById('settings-btn').click();
  await press('lb', sheets());
  assert.equal(fieldInput(screen(), 'Weight (lb)').value, '141.1');
  await press('kg', sheets());
  assert.equal(fieldInput(screen(), 'Weight (kg)').value, '64');
  sheets().replaceChildren();
});

test('finishing the setup saves profile, bodyweight and nutrition goals, then opens Nutrition', async () => {
  await fill('Age', '29');
  await fill('Height (cm)', '168');
  await fill('Activity', 'moderate');
  await press('Cut');
  await press('Save and start');
  assert.equal(profile.isComplete(), true);
  assert.equal(profile.get().sex, 'female');
  assert.equal(profile.latestBodyweight().weightKg, 64);
  assert.equal(profile.latestBodyweight().source, 'onboarding');
  // BMR 640 + 1050 - 145 - 161 = 1384, x1.55 = 2145, -550 = 1595 -> 1600
  assert.deepEqual(goals(), { calories: 1600, protein: 128, carbs: 173, fat: 44 });
  assert.equal(globalThis.location.hash, '#/nutrition');
  await go('#/nutrition');
  assert.ok(screen().querySelector('.screen--nutrition'), 'no more redirect');
  assert.match(screen().textContent, /of 1[.,’']?600 kcal/);
});

test('manual logging still works with the computed goals', async () => {
  await press('Quick add');
  await type(fieldInput(sheets(), 'Calories (kcal)'), '300');
  await press('Add', sheets());
  assert.equal(store.collection('nutrition', 'entries').all()[0].calories, 300);
  sheets().replaceChildren();
});

test('editing the name keeps hand-made goals; changing the goal recalculates them', async () => {
  store.doc('nutrition', 'goals').set({ calories: 1750, protein: 140, carbs: 150, fat: 60 });
  const before = profile.get();
  await go('#/profile');
  await fill('Name (optional)', 'Lena K');
  await press('Save changes');
  assert.equal(profile.get().name, 'Lena K');
  assert.equal(profile.get().ageAsOf, before.ageAsOf);
  assert.equal(goals().calories, 1750);
  await press('Maintain');
  await press('Save changes');
  assert.equal(goals().calories, 2150); // 2145 -> 2150
});

test('logging a new weight offers to recalculate and changes goals only on request', async () => {
  await go('#/profile');
  assert.equal(byText(screen(), 'button', 'Recalculate with new weight'), undefined);
  await fill('Bodyweight today (kg)', '70');
  await press('Log weight');
  assert.equal(profile.latestBodyweight().weightKg, 70);
  assert.equal(goals().calories, 2150, 'not changed on its own');
  await press('Recalculate with new weight');
  assert.equal(goals().calories, 2240); // BMR 1444 x1.55 = 2238
  assert.equal(byText(screen(), 'button', 'Recalculate with new weight'), undefined);
});

test('"Recalculate goals" replaces hand-made goals, and an invalid weight is refused', async () => {
  store.doc('nutrition', 'goals').set({ calories: 1, protein: 1, carbs: 1, fat: 1 });
  await press('Recalculate goals');
  assert.equal(goals().calories, 2240);
  await fill('Bodyweight today (kg)', '5');
  await press('Log weight');
  assert.equal(profile.latestBodyweight().weightKg, 70);
  assert.match(document.getElementById('toasts').textContent, /25–350 kg/);
});

test('the only bodyweight entry cannot be removed (ranks and goals need one)', () => {
  assert.equal(profile.bodyweightLog().length, 1);
  assert.equal(screen().querySelectorAll('.profile-remove').length, 0);
});
