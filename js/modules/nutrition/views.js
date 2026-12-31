// Screen and sheets of the nutrition tracker. Owner: Nutrition Developer.
// User and Open Food Facts text only goes through ui.h() children (textContent), never innerHTML.
import { scaleMacros, isBarcode } from './logic.js';
import { createAnalyzer, compressImage, signInNeeded } from './photo.js';
import { photoSheet } from './photo-view.js';
import { editMealSheet, foodCount, mealTotals, saveMealSheet } from './meals-view.js';
import { mondayOf } from './week.js';
import { renderWeek } from './week-view.js';

const SECOND_TAP_MS = 600; // a second tap this soon after a saved meal was logged belongs to the first one
const GROUPS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };

function mealByTime(hour = new Date().getHours()) {
  if (hour < 11) return 'breakfast';
  if (hour < 15) return 'lunch';
  if (hour >= 17 && hour < 22) return 'dinner';
  return 'snack';
}

/** Browser side of photo logging; tests pass their own. */
function browserPhoto() {
  const media = globalThis.navigator?.mediaDevices;
  return {
    needsSignIn: signInNeeded(),
    analyze: createAnalyzer(),
    compress: (source) => compressImage(source),
    getUserMedia: media?.getUserMedia ? (c) => media.getUserMedia(c) : undefined,
  };
}

export function createViews({ tracker, off, db, photo }) {
  let ctx = null;
  let ui = null;
  let root = null;
  let shownDate = '';
  let tab = null; // 'favorites' | 'recents' | 'meals'
  let openSheet = null;
  let notice = null; // { ids, meal, mealGroup }: the saved meal logged last, with its Undo
  let holdUntil = 0;
  const anchors = new Map(); // buttons that get the focus back after a redraw: 'meal:<id>' and 'add:<group>'

  const macroLine = (m) => `P ${ui.fmt(m.protein, 1)} · C ${ui.fmt(m.carbs, 1)} · F ${ui.fmt(m.fat, 1)}`;
  const basisLabel = (food) => (food.basis === '100g' ? '100 g' : 'portion');
  const kcalText = (food) => (Number.isFinite(food.per.calories) ? `${ui.fmt(food.per.calories)} kcal` : 'kcal unknown');
  const numberValue = (input, fallback = 0) => (input.value.trim() === '' ? fallback : ui.parseNumber(input.value));

  /** One sheet at a time; closed on route change. */
  function open(title, content, onClose) {
    openSheet?.close();
    const s = ui.sheet({ title, content, onClose: () => { if (openSheet === s) openSheet = null; onClose?.(); } });
    openSheet = s;
    return s;
  }

  /** Run a tracker action; show validation errors as a toast. */
  function attempt(action, message) {
    try { action(); }
    catch (e) { ui.toast(e.message, { variant: 'danger' }); return false; }
    if (message) ui.toast(message, { variant: 'success' });
    openSheet?.close();
    render();
    return true;
  }

  // ---------- saved meals ----------
  /** Any click right after a meal was logged: the rest of a double tap (it could hit whatever is under a closed sheet). */
  function swallow(e) {
    if (Date.now() >= holdUntil) return;
    holdUntil = Date.now() + SECOND_TAP_MS; // also a held-down Enter key
    e.preventDefault();
    e.stopPropagation();
  }
  const focusOn = (key) => anchors.get(key)?.focus({ preventScroll: true });

  function logMeal(meal, mealGroup, from) {
    if (Date.now() < holdUntil) return;
    const before = notice;
    const ok = attempt(() => {
      const ids = tracker.logMeal(meal.id, { mealGroup }).map((e) => e.id);
      notice = { ids, meal, mealGroup };
    });
    if (!ok) { notice = before; return; }
    holdUntil = Date.now() + SECOND_TAP_MS;
    focusOn(from);
    ui.announce(`${meal.name} added to ${GROUPS[mealGroup]}. The Undo button follows.`);
  }

  /** Stays in its place in the page until the screen is left, so it covers nothing and nobody has to hurry. */
  function undoRow() {
    const { ids, meal, mealGroup } = notice;
    return ui.h('div', { class: 'nutrition-undo' },
      ui.h('span', {}, `“${meal.name}” added to ${GROUPS[mealGroup]}`),
      ui.button({ label: 'Undo', size: 'sm', ariaLabel: `Undo adding ${meal.name}`, onClick: () => {
        const from = noticeInTab() ? `meal:${meal.id}` : `add:${mealGroup}`;
        if (attempt(() => { tracker.removeEntries(ids); notice = null; }, 'Removed again')) focusOn(from);
      } }));
  }
  /** Under the saved meal while it is on the screen, else in the card of the meal it was added to. */
  const noticeInTab = () => tab === 'meals' && !!tracker.meals.get(notice.meal.id);

  function mealRow(meal, onPick, trail) {
    const t = mealTotals(meal);
    return ui.h('li', { class: 'fq-list-item' },
      ui.h('button', { type: 'button', class: 'nutrition-food', onClick: onPick },
        ui.h('span', { class: 'fq-list-item__title' }, meal.name),
        ui.h('span', { class: 'fq-list-item__meta' }, `${foodCount(meal.items.length)} · ${ui.fmt(t.calories)} kcal · ${macroLine(t)}`)),
      trail ?? null);
  }

  const mealEnv = () => ({ ui, meals: tracker.meals, open, attempt, macroLine });

  function mealsTab() {
    const meals = tracker.meals.list();
    if (!meals.length) return ui.h('p', { class: 'fq-card__subtitle nutrition-hint' }, 'Log a meal, then tap “Save as meal” below it to add it here.');
    return [
      ui.h('p', { class: 'fq-card__subtitle nutrition-hint' }, 'One tap adds all foods of a meal to today.'),
      ui.list(meals.flatMap((m) => {
        const row = mealRow(m, () => logMeal(m, m.mealGroup, `meal:${m.id}`),
          ui.button({ label: 'Edit', size: 'sm', variant: 'ghost', ariaLabel: `Edit ${m.name}`, onClick: () => editMealSheet(mealEnv(), m) }));
        anchors.set(`meal:${m.id}`, row.childNodes[0]);
        return notice?.meal.id === m.id ? [row, ui.h('li', {}, undoRow())] : [row];
      })),
    ];
  }

  function form(onSubmit, ...children) {
    return ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => { e.preventDefault(); onSubmit(); } }, ...children);
  }

  function select(options, value) {
    const el = ui.h('select', { class: 'fq-input' }, Object.entries(options).map(([v, label]) => ui.h('option', { value: v }, label)));
    el.value = value;
    return el;
  }
  const mealSelect = (group) => select(GROUPS, group ?? mealByTime());
  const submit = (label) => ui.button({ label, type: 'submit', variant: 'primary', block: true });

  // ---------- add: quick ----------
  function quickAdd(group) {
    const name = ui.input({ placeholder: 'optional', maxlength: '120', autocomplete: 'off' });
    const meal = mealSelect(group);
    const fields = {
      calories: ui.numberInput({ min: '0' }), protein: ui.numberInput({ min: '0' }),
      carbs: ui.numberInput({ min: '0' }), fat: ui.numberInput({ min: '0' }),
    };
    open('Quick add', () => form(
      () => attempt(() => tracker.quickAdd({
        mealGroup: meal.value, name: name.value,
        ...Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, numberValue(el)])),
      }), 'Added'),
      ui.h('div', { class: 'fq-grid' },
        ui.field({ label: 'Calories (kcal)', input: fields.calories }), ui.field({ label: 'Protein (g)', input: fields.protein }),
        ui.field({ label: 'Carbs (g)', input: fields.carbs }), ui.field({ label: 'Fat (g)', input: fields.fat })),
      ui.field({ label: 'Name', input: name }),
      ui.field({ label: 'Meal', input: meal }),
      submit('Add')));
  }

  // ---------- add: a known food ----------
  function amountSheet(food, group) {
    const byGrams = food.basis === '100g';
    const amount = ui.numberInput({ min: '0', value: ui.inputValue(food.lastAmount ?? (byGrams ? food.servingGrams ?? 100 : 1)) });
    const meal = mealSelect(group);
    const preview = ui.h('p', { class: 'nutrition-preview', 'aria-live': 'polite' });
    // Open Food Facts sometimes has macros but no energy: ask instead of logging 0 kcal.
    const missing = !Number.isFinite(food.per.calories);
    const kcal = missing ? ui.numberInput({ min: '0' }) : null;
    const chosen = () => (missing
      ? { ...food, per: { ...food.per, calories: kcal.value.trim() === '' ? null : ui.parseNumber(kcal.value) } }
      : food);
    const update = () => {
      const v = ui.parseNumber(amount.value);
      const now = chosen();
      const m = scaleMacros(now, Number.isFinite(v) && v > 0 ? v : 0);
      preview.textContent = `${Number.isFinite(now.per.calories) ? ui.fmt(m.calories) : '?'} kcal · ${macroLine(m)}`;
    };
    amount.addEventListener('input', update);
    kcal?.addEventListener('input', update);
    update();
    const estimate = food.per.protein * 4 + food.per.carbs * 4 + food.per.fat * 9;
    open(food.name, () => form(
      () => attempt(() => tracker.logFood(chosen(), { amount: ui.parseNumber(amount.value), mealGroup: meal.value }), 'Added'),
      ui.h('p', { class: 'fq-card__subtitle' }, `Per ${basisLabel(food)}: ${kcalText(food)} · ${macroLine(food.per)}`),
      missing ? ui.field({ label: `Calories per ${basisLabel(food)} (kcal)`, input: kcal }) : null,
      missing ? ui.h('p', { class: 'fq-card__subtitle' }, `No calorie value in the data. Check the package; the macros suggest about ${ui.fmt(estimate)} kcal.`) : null,
      ui.field({ label: byGrams ? 'Amount (g)' : 'Portions', input: amount }),
      ui.field({ label: 'Meal', input: meal }),
      preview,
      submit('Add')));
  }

  // ---------- add: Open Food Facts ----------
  const offNote = () => ui.h('p', { class: 'fq-card__subtitle' },
    'Data from Open Food Facts (ODbL). Only your search term or the barcode is sent.');

  function search(group) {
    const term = ui.input({ type: 'search', placeholder: 'e.g. skyr', maxlength: '100', enterkeyhint: 'search' });
    const results = ui.h('div', { 'aria-live': 'polite' });
    const go = submit('Search');
    let run = 0;
    async function doSearch() {
      if (!term.value.trim()) return;
      const mine = ++run;
      go.disabled = true;
      results.replaceChildren(ui.h('p', { class: 'fq-card__subtitle' }, 'Searching…'));
      let content;
      try {
        const foods = await off.search(term.value);
        content = foods.length
          ? ui.list(foods.map((f) => foodRow(f, () => amountSheet(f, group))))
          : ui.emptyState({ title: 'No results', text: 'Try another word or use quick add.', action: ui.button({ label: 'Quick add', onClick: () => quickAdd(group) }) });
      } catch (e) {
        content = ui.emptyState({ title: 'Search unavailable', text: e.message, action: ui.button({ label: 'Quick add', onClick: () => quickAdd(group) }) });
      }
      if (mine !== run) return;
      go.disabled = false;
      results.replaceChildren(content);
    }
    open('Search food', () => ui.h('div', { class: 'fq-form' },
      form(doSearch, ui.field({ label: 'Product name', input: term }), go), results, offNote()));
  }

  function barcode(group) {
    const code = ui.input({ inputmode: 'numeric', autocomplete: 'off', maxlength: '14', placeholder: 'digits under the bars' });
    const status = ui.h('p', { class: 'fq-card__subtitle', 'aria-live': 'polite' });
    const video = ui.h('video', { class: 'nutrition-video', playsinline: true, muted: true, hidden: true });
    const go = submit('Look up');
    let stream = null;
    let timer = 0;
    let closed = false;
    let sheet = null;

    function stopCamera() {
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      video.hidden = true;
    }

    async function lookup() {
      const value = code.value.replace(/\s/g, '');
      go.disabled = true;
      status.textContent = 'Looking up…';
      try {
        const food = await off.lookup(value);
        if (openSheet === sheet) amountSheet(food, group);
      } catch (e) {
        status.textContent = e.message;
      }
      go.disabled = false;
    }

    async function scan() {
      stopCamera();
      try {
        const detector = new globalThis.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (closed) { media.getTracks().forEach((t) => t.stop()); return; }
        stream = media;
        video.srcObject = media;
        video.hidden = false;
        await video.play();
        status.textContent = 'Point the camera at the barcode.';
        const tick = async () => {
          if (!stream) return;
          let found = null;
          try { found = (await detector.detect(video)).find((r) => isBarcode(r.rawValue)); }
          catch { /* frame not ready */ }
          if (!stream) return;
          if (found) { stopCamera(); code.value = found.rawValue; lookup(); return; }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch {
        stopCamera();
        status.textContent = 'Camera not available. Type the code instead.';
      }
    }

    const canScan = 'BarcodeDetector' in globalThis && !!navigator.mediaDevices?.getUserMedia;
    sheet = open('Barcode', () => ui.h('div', { class: 'fq-form' },
      canScan
        ? ui.button({ label: 'Scan with camera', onClick: scan, block: true })
        : ui.h('p', { class: 'fq-card__subtitle' }, 'Camera scanning is not supported in this browser. Type the code instead.'),
      video,
      form(lookup, ui.field({ label: 'Barcode', input: code }), go),
      status,
      ui.button({ label: 'Quick add instead', variant: 'ghost', onClick: () => quickAdd(group) }),
      offNote()), () => { closed = true; stopCamera(); });
  }

  // ---------- add: photo ----------
  /** Logs the photo result without closing its sheet; a changed result is stored first, then the old entries go. */
  function savePhoto(items, mealGroup, replaceIds) {
    let ids;
    try {
      ids = tracker.logPhoto(items, { mealGroup }).map((e) => e.id);
      if (replaceIds.length) tracker.removeEntries(replaceIds);
    } catch (e) { ui.toast(e.message, { variant: 'danger' }); return null; }
    render();
    return { ids, mealGroup, label: GROUPS[mealGroup] };
  }
  function removePhoto(ids) {
    try { tracker.removeEntries(ids); }
    catch (e) { ui.toast(e.message, { variant: 'danger' }); return false; }
    ui.toast('Removed again', { variant: 'success' });
    render();
    return true;
  }

  function photoLog(group) {
    photoSheet({
      ui, db, photo: photo ?? browserPhoto(), account: ctx.account, open,
      mealSelect: () => mealSelect(group),
      save: savePhoto, remove: removePhoto,
      fallbacks: [{ label: 'Quick add', run: () => quickAdd(group) }, { label: 'Search food', run: () => search(group) }],
      signedOutFallbacks: [{ label: 'Search food', run: () => search(group) }, { label: 'Barcode', run: () => barcode(group) },
        ...(tracker.meals.list().length ? [{ label: 'Saved meals', run: () => addMenu(group) }] : [])],
    });
  }

  // ---------- goals ----------
  function goalsSheet() {
    const current = tracker.goals();
    const inputs = Object.fromEntries(['calories', 'protein', 'carbs', 'fat'].map((k) => [k, ui.numberInput({ min: '1', value: String(current[k]) })]));
    const fromProfile = () => (ctx.profile ? ui.card({ title: 'From your profile', subtitle: 'Calories and macros from your body data and latest weight.' },
      ui.h('div', { class: 'fq-row' },
        ui.button({ label: 'Recalculate', onClick: () => attempt(() => {
          if (!tracker.goalsFromProfile({ force: true })) throw new Error('Finish your profile first.');
        }, 'Goals saved') }),
        ui.button({ label: 'Edit profile', onClick: () => { openSheet?.close(); ctx.navigate('profile'); } }))) : null);

    open('Daily goals', () => ui.h('div', { class: 'fq-form' },
      form(() => attempt(() => tracker.saveGoals(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, ui.parseNumber(el.value, { whole: true })]))), 'Goals saved'),
        ui.h('div', { class: 'fq-grid' },
          ui.field({ label: 'Calories (kcal)', input: inputs.calories }), ui.field({ label: 'Protein (g)', input: inputs.protein }),
          ui.field({ label: 'Carbs (g)', input: inputs.carbs }), ui.field({ label: 'Fat (g)', input: inputs.fat })),
        submit('Save goals')),
      fromProfile()));
  }

  // ---------- screen ----------
  function foodRow(food, onPick, extra) {
    return ui.h('li', { class: 'fq-list-item' },
      ui.h('button', { type: 'button', class: 'nutrition-food', onClick: onPick },
        ui.h('span', { class: 'fq-list-item__title' }, food.name),
        ui.h('span', { class: 'fq-list-item__meta' }, `${kcalText(food)} / ${basisLabel(food)} · ${macroLine(food.per)}`)),
      extra ?? null);
  }

  function summary() {
    const t = tracker.totals();
    const g = tracker.goals();
    const left = Math.round(g.calories - t.calories);
    const bar = (key, label) => ui.progressBar({ label, value: t[key], max: g[key], unit: 'g', color: `var(--fq-macro-${key})` });
    return ui.card({ glow: true },
      ui.h('div', { class: 'nutrition-summary' },
        ui.ring({
          value: t.calories, max: g.calories, size: 140, stroke: 12, label: 'kcal',
          color: left < 0 ? 'var(--fq-danger)' : 'var(--fq-macro-calories)',
          center: [
            ui.h('div', { class: 'fq-ring__value' }, ui.fmt(t.calories)),
            ui.h('div', { class: 'fq-ring__label' }, `of ${ui.fmt(g.calories)} kcal`),
            ui.h('div', { class: 'fq-ring__label' }, left >= 0 ? `${ui.fmt(left)} left` : `${ui.fmt(-left)} over`),
          ],
        }),
        ui.h('div', { class: 'nutrition-bars' }, bar('protein', 'Protein'), bar('carbs', 'Carbs'), bar('fat', 'Fat'))),
      tracker.hasGoals() ? null : ui.h('p', { class: 'fq-card__subtitle nutrition-hint' }, 'These are example goals. Tap “Goals” to set yours.'));
  }

  function shortcuts() {
    const favorites = tracker.favorites();
    const recents = tracker.recents();
    const meals = tracker.meals.list();
    if (!favorites.length && !recents.length && !meals.length && !tracker.entries(shownDate).length) return null;
    tab ??= meals.length ? 'meals' : favorites.length ? 'favorites' : 'recents';
    const foods = tab === 'favorites' ? favorites : recents;
    return ui.card({},
      ui.segmented({
        label: 'Saved foods', value: tab,
        options: [{ value: 'favorites', label: 'Favorites' }, { value: 'recents', label: 'Recent' }, { value: 'meals', label: 'Meals' }],
        onChange: (v) => { tab = v; render(); },
      }),
      tab === 'meals' ? mealsTab() : foods.length
        ? ui.list(foods.map((f) => foodRow(f, () => amountSheet(f), ui.h('button', {
          type: 'button', class: ['icon-btn', f.favorite && 'nutrition-star'], 'aria-pressed': String(!!f.favorite),
          'aria-label': `Favorite ${f.name}`, onClick: () => { tracker.toggleFavorite(f.id); render(); },
        }, f.favorite ? '★' : '☆'))))
        : ui.h('p', { class: 'fq-card__subtitle nutrition-hint' }, tab === 'favorites' ? 'Tap ☆ on a recent food to keep it here.' : 'Foods you log show up here.'));
  }

  function mealCard(group, entries) {
    const mine = entries.filter((e) => e.mealGroup === group);
    const kcal = mine.reduce((s, e) => s + e.calories, 0);
    const add = ui.button({ label: '+ Add', size: 'sm', ariaLabel: `Add to ${GROUPS[group]}`, onClick: () => addMenu(group) });
    anchors.set(`add:${group}`, add);
    return ui.card({
      title: GROUPS[group],
      subtitle: mine.length ? `${ui.fmt(kcal)} kcal` : 'Nothing logged yet',
      class: `nutrition-meal nutrition-meal--${group}`,
      actions: add,
    }, notice?.mealGroup === group && !noticeInTab() ? undoRow() : null, mine.length
      ? ui.list(mine.map((e) => ui.listItem({
        title: e.name,
        meta: macroLine(e),
        trail: ui.h('span', { class: 'nutrition-trail' }, `${ui.fmt(e.calories)} kcal`,
          ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${e.name}`, onClick: () => attempt(() => tracker.removeEntry(e.id)) }, '✕')),
      })))
      : null, mine.length
      ? ui.button({ label: 'Save as meal', size: 'sm', variant: 'ghost', ariaLabel: `Save ${GROUPS[group]} as meal`,
        onClick: () => saveMealSheet(mealEnv(), { mealGroup: group, groupLabel: GROUPS[group], entries: mine }) })
      : null);
  }

  function addButtons(group) {
    return ui.h('div', { class: 'fq-row nutrition-actions' },
      ui.button({ label: 'Quick add', variant: 'primary', onClick: () => quickAdd(group) }),
      ui.button({ label: 'Search', onClick: () => search(group) }),
      ui.button({ label: 'Barcode', onClick: () => barcode(group) }),
      ui.button({ label: '📷 Photo', ariaLabel: 'Log food with a photo', onClick: () => photoLog(group) }));
  }

  function addMenu(group) {
    const meals = tracker.meals.list();
    open(`Add to ${GROUPS[group]}`, () => [addButtons(group), meals.length ? ui.h('div', { class: 'nutrition-saved' },
      ui.h('h3', {}, 'Saved meals'), ui.list(meals.map((m) => mealRow(m, () => logMeal(m, group, `add:${group}`))))) : null]);
  }

  function render() {
    if (!root) return;
    shownDate = ui.todayKey();
    ui.clear(root);
    if (ctx.params?.[0] === 'week') { renderWeek(root, ctx, tracker); return; }
    const scroll = window.scrollY;
    const entries = tracker.entries(shownDate);
    if (notice && !entries.some((e) => notice.ids.includes(e.id))) notice = null; // nothing left to undo
    anchors.clear();
    root.append(...[
      ui.screenHead({
        title: 'Nutrition',
        subtitle: ui.fmtDate(shownDate, { weekday: 'long', day: 'numeric', month: 'long' }),
        actions: ui.h('div', { class: 'fq-row' },
          ui.button({ label: 'Week', size: 'sm', onClick: () => ctx.navigate(`nutrition/week/${mondayOf(shownDate)}`) }),
          ui.button({ label: 'Goals', size: 'sm', onClick: goalsSheet })),
      }),
      summary(),
      addButtons(),
      shortcuts(),
      ...Object.keys(GROUPS).map((g) => mealCard(g, entries)),
    ].filter(Boolean));
    window.scrollTo(0, scroll);
  }

  /** The app may stay open past midnight. */
  function onVisible() {
    if (document.visibilityState === 'visible' && ui.todayKey() !== shownDate) { tracker.closeDay(); render(); }
  }

  return {
    mount(el, context) {
      root = el; ctx = context; ui = context.ui;
      openSheet?.close();
      notice = null;
      tracker.closeDay();
      render();
      document.addEventListener('visibilitychange', onVisible);
      document.addEventListener('click', swallow, true);
    },
    unmount() {
      openSheet?.close();
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('click', swallow, true);
      notice = null;
      root = null;
    },
  };
}
