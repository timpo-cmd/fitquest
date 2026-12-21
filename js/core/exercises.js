// Exercise library shared by Training (picker, history) and Ranks (standards, muscles). Pure: no DOM, no storage.
// Nothing here is stored: a logged exercise keeps the name the user gave it, and matchExercise(name) finds its
// library entry when it is read. So old free-text names ("Bankdrücken") and backups work without a migration.
// Entry: { id, name, aliases, muscles, standard?, load? }
//   id        = exerciseIdFor(name); shared key of all names of one exercise (see exerciseKey)
//   standard  = id in js/modules/ranks/standards.js; without it the exercise has no rank
//   load      = 'dumbbell'   the logged weight is that of ONE dumbbell
//               'bodyweight' the logged weight is only the added weight; the lifted load is bodyweight + added weight

export const MUSCLE_LABELS = {
  chest: 'Chest', shoulders: 'Shoulders', triceps: 'Triceps', biceps: 'Biceps', traps: 'Traps', lats: 'Upper back',
  lowerback: 'Lower back', glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings',
  adductors: 'Adductors', calves: 'Calves', forearms: 'Forearms', abs: 'Abs',
};
// Extra search words per muscle (never shown).
const MUSCLE_WORDS = {
  chest: 'brust', shoulders: 'schultern', triceps: 'trizeps arme arms', biceps: 'bizeps arme arms', traps: 'nacken trapez',
  lats: 'rücken lat back', lowerback: 'unterer rücken', glutes: 'po gesäss beine legs', quads: 'oberschenkel quadrizeps beine legs',
  hamstrings: 'beinbizeps beine legs', adductors: 'adduktoren beine legs', calves: 'waden beine legs', forearms: 'unterarme arms',
  abs: 'bauch core',
};

/** Raw id of a typed name (also the stored exerciseId): case and spacing do not matter. */
export function exerciseIdFor(name) {
  const norm = String(name).trim().toLowerCase().replace(/\s+/g, ' ');
  const slug = norm.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return `ex-${slug || [...norm].map((c) => c.codePointAt(0).toString(16)).join('-')}`;
}

// An alias starting with "=" only matches exactly: with typo tolerance it would also catch other exercises.
const ex = (name, muscles, aliases = [], extra = {}) => ({ id: exerciseIdFor(name), name, aliases, muscles, ...extra });
const DB = { load: 'dumbbell' };
const BW = { load: 'bodyweight' };
const std = (standard, more = {}) => ({ standard, ...more });

export const EXERCISES = [
  // ---- chest ----
  ex('Bench press', ['chest', 'triceps', 'shoulders'],
    ['Bench', 'Flat bench', 'Flat bench press', 'Bankdrücken', 'Flachbankdrücken', 'Bankdrück', 'Barbell bench press'], std('bench')),
  ex('Incline bench press', ['chest', 'shoulders', 'triceps'], ['Incline bench', 'Schrägbankdrücken', 'Schrägbank'], std('incline-bench')),
  ex('Dumbbell bench press', ['chest', 'triceps', 'shoulders'],
    ['Dumbbell bench', 'Dumbbell press', 'Dumbbell flat bench press', 'Kurzhantel Bankdrücken', 'Kurzhantel Flachbankdrücken'], std('db-bench', DB)),
  ex('Incline dumbbell press', ['chest', 'shoulders', 'triceps'],
    ['Incline dumbbell bench press', 'Kurzhantel Schrägbankdrücken', 'Kurzhantel Schrägbank'], DB),
  ex('Decline bench press', ['chest', 'triceps'], ['Decline bench', 'Negativbankdrücken']),
  ex('Machine chest press', ['chest', 'triceps', 'shoulders'], ['Chest press', 'Brustpresse', 'Brustpresse Maschine']),
  ex('Pec deck', ['chest'], ['Butterfly', 'Butterfly Maschine', 'Pec deck machine', 'Machine fly']),
  ex('Cable fly', ['chest'], ['Cable crossover', 'Cable flys', 'Cable flyes', 'Kabel Fliegende', 'Fliegende am Kabel', 'Kabel Butterfly']),
  ex('Dumbbell fly', ['chest'], ['Dumbbell flys', 'Dumbbell flyes', 'Kurzhantel Fliegende', 'Fliegende'], DB),
  ex('Push-up', ['chest', 'triceps', 'shoulders'], ['Push-ups', 'Liegestütz', 'Liegestütze', 'Liegestützen']),
  ex('Dip', ['chest', 'triceps', 'shoulders'],
    ['Dips', 'Weighted dip', 'Weighted dips', 'Dips mit Zusatzgewicht', 'Dips mit Gewicht', 'Barrenstütz', 'Barrenstütze', 'Dips am Barren',
      'Barrendips', 'Parallel bar dips', 'Chest dips', 'Triceps dips', 'Trizeps Dips'], std('dip', BW)),
  // ---- back ----
  ex('Pull-up', ['lats', 'biceps'],
    ['Pull-ups', 'Weighted pull-up', 'Weighted pull-ups', 'Klimmzug', 'Klimmzüge', 'Klimmzüge mit Zusatzgewicht', 'Klimmzüge mit Gewicht',
      'Klimmzüge Obergriff', 'Klimmzüge im Obergriff', 'Klimmzüge breit', 'Wide grip pull-ups'], std('pull-up', BW)),
  ex('Chin-up', ['lats', 'biceps'],
    ['Chin-ups', 'Weighted chin-up', 'Weighted chin-ups', 'Klimmzüge Untergriff', 'Klimmzüge im Untergriff'], std('pull-up', BW)),
  ex('Assisted pull-up', ['lats', 'biceps'],
    ['Assisted pull-ups', 'Assisted pull-up machine', 'Klimmzüge unterstützt', 'Unterstützte Klimmzüge', 'Klimmzüge Maschine', 'Klimmzugmaschine', 'Klimmzüge mit Band']),
  ex('Lat pulldown', ['lats', 'biceps'],
    ['Pulldown', 'Pulldowns', 'Lat pulldowns', 'Latzug', 'Latziehen', 'Latzug breit', 'Latzug eng', 'Cable lat pulldown', 'Latzug Maschine', 'Latzug am Kabel']),
  ex('Barbell row', ['lats', 'biceps'],
    ['Row', 'Bent-over row', 'Pendlay row', 'Langhantelrudern', 'Rudern vorgebeugt', 'Vorgebeugtes Rudern', '=LH Rudern', '=BB Rudern'], std('row')),
  ex('Dumbbell row', ['lats', 'biceps'], ['One-arm dumbbell row', 'Kurzhantelrudern', 'Kurzhantelrudern einarmig', 'Einarmiges Kurzhantelrudern'], DB),
  ex('Seated cable row', ['lats', 'biceps'], ['Cable row', 'Cable rows', 'Seated row', 'Kabelrudern', 'Kabelrudern sitzend', 'Rudern am Kabelzug sitzend']),
  ex('Machine row', ['lats', 'biceps'], ['Chest-supported row', 'Rudern Maschine']),
  ex('T-bar row', ['lats', 'biceps'], ['T-bar rows', 'T-Bar Rudern', 'T-Hantel Rudern']),
  ex('Straight-arm pulldown', ['lats'], ['Cable straight-arm pulldown', 'Cable pullover', 'Überzüge am Kabel']),
  ex('Dumbbell pullover', ['lats', 'chest'], ['Pullover', 'Kurzhantel Überzüge', 'Überzüge']),
  ex('Back extension', ['lowerback', 'glutes', 'hamstrings'], ['Back extensions', 'Hyperextension', 'Hyperextensions', 'Rückenstrecker', 'Rückenstrecken']),
  ex('Shrug', ['traps'], ['Shrugs', 'Barbell shrug', 'Barbell shrugs', 'Schulterheben', 'Nackenheben']),
  ex('Dumbbell shrug', ['traps'], ['Dumbbell shrugs', 'Kurzhantel Schulterheben'], DB),
  // ---- legs ----
  ex('Squat', ['quads', 'glutes'],
    ['Squats', 'Back squat', 'Kniebeuge', 'Kniebeugen', 'Kniebeuge hinten', 'Nackenkniebeuge', 'Tiefe Kniebeuge', 'Tiefe Kniebeugen'], std('squat')),
  ex('Front squat', ['quads', 'glutes'], ['Front squats', 'Frontkniebeuge', 'Frontkniebeugen'], std('front-squat')),
  ex('Leg press', ['quads', 'glutes'], ['Beinpresse', 'Fusspresse', 'Leg press machine', 'Beinpresse Maschine'], std('leg-press')),
  ex('Deadlift', ['hamstrings', 'glutes', 'lowerback', 'traps'], ['Deadlifts', 'Conventional deadlift', 'Kreuzheben'], std('deadlift')),
  ex('Sumo deadlift', ['hamstrings', 'glutes', 'lowerback', 'traps'], ['Sumo deadlifts', 'Sumo Kreuzheben'], std('deadlift')),
  ex('Romanian deadlift', ['hamstrings', 'glutes', 'lowerback'],
    ['RDL', 'Romanian deadlifts', 'Rumänisches Kreuzheben', 'Stiff-leg deadlift', 'Kreuzheben gestreckt', 'Gestrecktes Kreuzheben', 'Gestreckte Kreuzheben'], std('rdl')),
  ex('Dumbbell Romanian deadlift', ['hamstrings', 'glutes', 'lowerback'], ['Dumbbell RDL', 'Kurzhantel Rumänisches Kreuzheben'], DB),
  ex('Hip thrust', ['glutes'], ['Hip thrusts', 'Hüftstoss', 'Hüftheben'], std('hip-thrust')),
  ex('Glute bridge', ['glutes'], ['Glute bridges', 'Beckenheben']),
  ex('Leg curl', ['hamstrings'],
    ['Leg curls', 'Lying leg curl', 'Seated leg curl', 'Hamstring curl', 'Hamstring curls', 'Leg curl machine', 'Beinbeuger', 'Beinbeuger liegend',
      'Beinbeuger sitzend', 'Beinbeuger Maschine', 'Beincurl', 'Beincurls'], std('leg-curl')),
  ex('Nordic curl', ['hamstrings'], ['Nordic curls', 'Nordic hamstring curl', 'Nordic hamstring curls']),
  ex('Leg extension', ['quads'], ['Leg extensions', 'Leg extension machine', 'Beinstrecker', 'Beinstrecken', 'Beinstrecker Maschine']),
  ex('Hack squat', ['quads', 'glutes'], ['Hack squats', 'Hack squat machine', 'Hackenschmidt', 'Hackenschmidt Kniebeuge', 'Hackenschmidt Maschine']),
  ex('Goblet squat', ['quads', 'glutes'], ['Goblet squats', 'Dumbbell goblet squat', 'Kettlebell goblet squat', 'Goblet Kniebeuge']),
  ex('Bulgarian split squat', ['quads', 'glutes'], ['Bulgarian split squats', 'Bulgarische Kniebeuge', 'Dumbbell Bulgarian split squat']),
  ex('Split squat', ['quads', 'glutes'], ['Split squats', 'Dumbbell split squat']),
  ex('Lunge', ['quads', 'glutes'],
    ['Lunges', 'Walking lunge', 'Walking lunges', 'Ausfallschritt', 'Ausfallschritte', 'Dumbbell lunge', 'Dumbbell lunges', 'Kurzhantel Ausfallschritte']),
  ex('Step-up', ['quads', 'glutes'], ['Step-ups', 'Dumbbell step-up', 'Dumbbell step-ups']),
  ex('Hip adduction', ['adductors'], ['Adduction', 'Adductor', 'Adductor machine', 'Adduktion', 'Adduktoren', 'Adduktoren Maschine']),
  ex('Hip abduction', ['glutes'], ['Abduction', 'Abductor', 'Abductor machine', 'Abduktion', 'Abduktoren', 'Abduktoren Maschine']),
  ex('Cable kickback', ['glutes'], ['Glute kickback', 'Cable glute kickback', 'Kickbacks am Kabel']),
  ex('Standing calf raise', ['calves'], ['Calf raise', 'Calf raises', 'Wadenheben', 'Wadenheben stehend', 'Calf raise machine', 'Wadenheben Maschine']),
  ex('Seated calf raise', ['calves'], ['Seated calf raises', 'Wadenheben sitzend', 'Sitzendes Wadenheben']),
  // ---- shoulders ----
  ex('Overhead press', ['shoulders', 'triceps'],
    ['OHP', 'Military press', 'Shoulder press', 'Standing press', 'Press', 'Schulterdrücken', 'Überkopfdrücken', 'Military Drücken',
      'Nackendrücken', 'Frontdrücken'], std('ohp')),
  ex('Dumbbell shoulder press', ['shoulders', 'triceps'],
    ['Seated dumbbell press', 'Dumbbell overhead press', 'Seated dumbbell shoulder press', 'Kurzhantel Schulterdrücken'], DB),
  ex('Machine shoulder press', ['shoulders', 'triceps'], ['Schulterpresse', 'Schulterpresse Maschine', 'Schulterdrücken Maschine']),
  ex('Arnold press', ['shoulders', 'triceps'], ['Dumbbell Arnold press', 'Arnold Drücken'], DB),
  ex('Lateral raise', ['shoulders'], ['Lateral raises', 'Side raise', 'Side raises', 'Seitheben', 'Dumbbell lateral raise', 'Kurzhantel Seitheben'], DB),
  ex('Cable lateral raise', ['shoulders'], ['Cable lateral raises', 'Seitheben am Kabel']),
  ex('Front raise', ['shoulders'], ['Front raises', 'Frontheben', 'Dumbbell front raise', 'Kurzhantel Frontheben'], DB),
  ex('Rear delt fly', ['shoulders'],
    ['Rear delt flys', 'Reverse fly', 'Reverse flys', 'Reverse Butterfly', 'Reverse Butterfly Maschine', 'Butterfly reverse', 'Vorgebeugtes Seitheben']),
  ex('Face pull', ['shoulders', 'traps'], ['Face pulls', 'Cable face pull', 'Face pulls am Kabel']),
  ex('Upright row', ['shoulders', 'traps'], ['Upright rows', 'Aufrechtes Rudern', 'Rudern aufrecht']),
  // ---- arms ----
  ex('Barbell curl', ['biceps'],
    ['Curl', 'Curls', 'Biceps curl', 'Biceps curls', 'Bizepscurl', 'Bizepscurls', 'Langhantelcurl', 'Langhantelcurls', 'Barbell curls'], std('curl')),
  ex('EZ-bar curl', ['biceps'],
    ['EZ-bar curls', 'EZ curl', 'EZ curls', 'EZ-bar biceps curl', 'SZ Bizepscurls', 'SZ Stange Curls', 'SZ Stangen Curls'], std('curl')),
  ex('Dumbbell curl', ['biceps'],
    ['Dumbbell curls', 'Dumbbell biceps curl', 'Dumbbell biceps curls', 'Kurzhantel Bizepscurls'], std('db-curl', DB)),
  ex('Hammer curl', ['biceps', 'forearms'], ['Hammer curls', 'Dumbbell hammer curl', 'Dumbbell hammer curls'], DB),
  ex('Cable curl', ['biceps'], ['Cable curls', 'Cable biceps curl', 'Bizepscurls am Kabel']),
  ex('Machine curl', ['biceps'], ['Machine curls', 'Machine biceps curl', 'Bizepsmaschine', 'Bizepscurls Maschine']),
  ex('Preacher curl', ['biceps'], ['Preacher curls', 'EZ preacher curl', 'Scottcurl', 'Scottcurls', 'Scott Curls SZ', 'Larry Scott Curls']),
  ex('Incline dumbbell curl', ['biceps'], ['Incline dumbbell curls', 'Incline curl', 'Incline curls', 'Schrägbankcurls', 'Kurzhantelcurls Schrägbank'], DB),
  ex('Concentration curl', ['biceps'], ['Concentration curls', 'Dumbbell concentration curl', 'Konzentrationscurl', 'Konzentrationscurls'], DB),
  ex('Triceps pushdown', ['triceps'],
    ['Pushdown', 'Pushdowns', 'Cable pushdown', 'Triceps cable pushdown', 'Triceps pushdowns', 'Trizepsdrücken', 'Trizepsdrücken am Kabel', 'Trizepsstrecken am Kabel']),
  ex('Overhead triceps extension', ['triceps'],
    ['Triceps extension', 'Triceps extensions', 'French press', 'Cable overhead triceps extension', 'Dumbbell overhead triceps extension',
      'Trizepsstrecken', 'Trizepsstrecken über Kopf']),
  ex('Skull crusher', ['triceps'], ['Skull crushers', 'Lying triceps extension', 'EZ skull crusher', 'Stirndrücken', 'SZ Stirndrücken']),
  ex('Close-grip bench press', ['triceps', 'chest'], ['Close-grip bench', 'Enges Bankdrücken', 'Bankdrücken eng', 'Bankdrücken enger Griff']),
  ex('Bench dip', ['triceps'], ['Bench dips', 'Bankdips', 'Dips an der Bank']),
  ex('Wrist curl', ['forearms'], ['Wrist curls', 'Unterarmcurl', 'Unterarmcurls', 'Handgelenkcurls']),
  // ---- core ----
  ex('Plank', ['abs'], ['Planks', 'Unterarmstütz']),
  ex('Crunch', ['abs'], ['Crunches', 'Bauchpresse', 'Machine crunch', 'Bauchmaschine']),
  ex('Sit-up', ['abs'], ['Sit-ups']),
  ex('Cable crunch', ['abs'], ['Cable crunches']),
  ex('Leg raise', ['abs'], ['Leg raises', 'Hanging leg raise', 'Hanging leg raises', 'Beinheben', 'Beinheben hängend', 'Hängendes Beinheben']),
  ex('Ab wheel rollout', ['abs'], ['Ab wheel', 'Ab roller', 'Ab rollout', 'Bauchroller']),
  ex('Russian twist', ['abs'], ['Russian twists']),
];

// ---------- name matching ----------
// Words that do not change which exercise it is (the default barbell version, filler words).
const FILLER = new Set(['barbell', 'langhantel', 'lh', 'bb', 'the', 'with', 'mit', 'am', 'an', 'der', 'die', 'das', 'flat',
  'conventional', 'standing', 'stehend', 'klassisch', 'classic']);

/** Lower case, umlauts/ß/accents folded (ä = ae = a), punctuation → spaces, filler words dropped. */
export function normalizeName(name, { keepFiller = false } = {}) {
  return String(name ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => w && (keepFiller || !FILLER.has(w))).join(' ');
}

// Another implement is another exercise. Its word is cut out of the name ("KH Bankdrücken" = dumbbell + "bankdrucken") and
// both sides must name the same implement, so "Dumbbell deadlift" never becomes the barbell lift.
const IMPLEMENTS = [
  ['dumbbell', /(^| )(kh|db)|kurz ?hantel(n(?= |$))?|dumb?bells?/g],
  ['kettlebell', /(^| )kb|kettlebells?/g],
  ['ez', /(^| )[se]z/g],
  ['cable', /kabel(zug)?|cables?/g],
  ['machine', /mas?chinen?/g],
  ['smith', /smith|multipresse/g],
];
// Words that make it another exercise. They stay in the name, but typo tolerance may not skip or invent them:
// "French press" is no bench press, "Trizepscurls" are no "Bizepscurls" (but "Bandrücken" is a typo of "Bankdrücken").
const VARIANTS = [/french/, /decline/, /negativ/, /hack/, /skull/, /goblet/, /zercher/, /sissy/, /bulgar/, /landmine/, /jefferson/,
  /latrud/, /assist/, /unterstutzt/, /band(?!r)/, /tri[cz]ep/];

const glue = (text) => text.replace(/ /g, '');
function cut(text) {
  const tags = [];
  let rest = text;
  for (const [tag, re] of IMPLEMENTS) {
    const next = rest.replace(re, ' ');
    if (next !== rest) tags.push(tag);
    rest = next;
  }
  return { rest: glue(rest), tags };
}

/** { tags, key, raw }: the implement/variant words of a name, and its spelling without and with the filler words. */
function parse(name) {
  const { rest: raw, tags } = cut(normalizeName(name, { keepFiller: true }));
  for (const re of VARIANTS) if (re.test(raw)) tags.push(re.source);
  return { tags: tags.join(), key: cut(normalizeName(name)).rest, raw };
}

const ALIASES = EXERCISES.flatMap((entry) => [entry.name, ...entry.aliases].map((alias) => {
  const { tags, raw } = parse(alias);
  return { entry, tags, text: raw, exactOnly: alias.startsWith('=') };
}));

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

function findExercise(name) {
  const { tags, key, raw } = parse(name);
  if (!raw) return null;
  const same = ALIASES.filter((a) => a.tags === tags);
  const exact = same.find((a) => a.text === raw) ?? same.find((a) => a.text === key && !a.exactOnly);
  if (exact) return exact.entry;
  const allowed = key.length >= 9 ? 2 : key.length >= 5 ? 1 : 0;
  if (!allowed) return null;
  let best = Infinity;
  let hits = new Set();
  for (const a of same) {
    if (a.exactOnly || Math.abs(a.text.length - key.length) > allowed) continue;
    const d = distance(key, a.text);
    if (d < best) { best = d; hits = new Set([a.entry]); } else if (d === best) hits.add(a.entry);
  }
  return best <= allowed && hits.size === 1 ? [...hits][0] : null;
}

const cache = new Map();
/** The library entry of a typed name or null. Exact spelling first, then small typos (only if one exercise is closest). */
export function matchExercise(name) {
  const text = String(name ?? '');
  if (!cache.has(text)) {
    if (cache.size >= 1000) cache.clear();
    cache.set(text, findExercise(text));
  }
  return cache.get(text);
}

/** Key under which history, charts, records and ranks of an exercise are put together: all names of one exercise share it. */
export const exerciseKey = (name) => matchExercise(name)?.id ?? exerciseIdFor(name);

/** 'Chest, Triceps' */
export const muscleText = (entry) => entry.muscles.map((m) => MUSCLE_LABELS[m]).join(', ');

// ---------- search ----------
const words = (text) => normalizeName(text, { keepFiller: true });
const SHORT = { kh: 'kurzhantel', db: 'dumbbell', lh: 'langhantel', bb: 'barbell' }; // while typing "KH Bank…"
const INDEX = EXERCISES.map((entry) => ({
  entry,
  names: [entry.name, ...entry.aliases].map(words),
  muscles: words(entry.muscles.map((m) => `${MUSCLE_LABELS[m]} ${MUSCLE_WORDS[m]}`).join(' ')),
}));

/** 0 (best) … 4, null = no hit. Every word of the query has to be found. */
function searchScore({ names, muscles }, query) {
  const parts = query.split(' ');
  const glued = glue(query);
  const contains = (n) => glue(n).includes(glued) || parts.every((w) => n.includes(w));
  const [name, ...aliases] = names;
  if (glue(name).startsWith(glued)) return 0;
  if (aliases.some((a) => glue(a).startsWith(glued))) return 1;
  if (contains(name)) return 2;
  if (aliases.some(contains)) return 3;
  const all = ` ${names.join(' ')} ${muscles}`;
  return parts.every((w) => all.includes(` ${w}`)) ? 4 : null;
}

/**
 * Picker list: [{ name, entry }] (entry null = one of the user's own exercises).
 * ownNames: names the user already used; those the library knows are left out.
 * Without a query: own exercises, then the ranked lifts, then the rest.
 */
export function searchExercises(query, ownNames = []) {
  const own = [...new Map(ownNames.map((n) => String(n ?? '').trim()).filter((n) => n && !matchExercise(n)).map((n) => [exerciseIdFor(n), n])).values()]
    .map((name) => ({ name, entry: null }));
  const text = words(query).split(' ').map((w) => SHORT[w] ?? w).join(' ');
  if (!text) {
    if (String(query ?? '').trim()) return [];
    const ranked = (yes) => EXERCISES.filter((e) => !!e.standard === yes).map((entry) => ({ name: entry.name, entry }));
    return [...own, ...ranked(true), ...ranked(false)];
  }
  const direct = matchExercise(query); // also finds "KH Bankdrücken" and small typos
  const hits = INDEX.map((item) => ({ name: item.entry.name, entry: item.entry, score: item.entry === direct ? -1 : searchScore(item, text) }))
    .filter((h) => h.score !== null)
    .sort((a, b) => a.score - b.score || Number(!!b.entry.standard) - Number(!!a.entry.standard))
    .map(({ name, entry }) => ({ name, entry }));
  return [...own.filter((o) => searchScore({ names: [words(o.name)], muscles: '' }, text) !== null), ...hits];
}

// Big leg lifts: the usual step is larger than for the rest.
const BIG_STEPS = new Set(['Squat', 'Front squat', 'Hack squat', 'Deadlift', 'Sumo deadlift', 'Romanian deadlift', 'Leg press', 'Hip thrust'].map(exerciseIdFor));

/** Smallest sensible weight increase of an exercise in the unit on screen (dumbbells: per dumbbell). */
export function weightStep(name, units) {
  const entry = matchExercise(name);
  if (entry && BIG_STEPS.has(entry.id)) return units === 'lb' ? 10 : 5;
  if (units === 'lb') return 5;
  return entry?.load === 'dumbbell' ? 2 : 2.5;
}
