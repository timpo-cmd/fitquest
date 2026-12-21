// Ranks: strength standards per lift + tolerant exercise-name matching (German + English). Owner: Rank Developer.
// A standard = 1RM / bodyweight ratios for Bronze … Grandmaster (7 thresholds; below the first = Unranked).
// Women's thresholds = men's × a per-lift factor. Rationale and the full table: docs/ranks.md.

const lift = (label, male, femaleFactor, aliases) => ({ label, male, femaleFactor, aliases });

export const STANDARDS = {
  bench: lift('Bench press', [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], 0.6,
    ['bench', 'benchpress', 'flatbench', 'flatbenchpress', 'bankdrucken', 'flachbankdrucken', 'bankdruck']),
  squat: lift('Squat', [0.75, 1, 1.25, 1.5, 1.75, 2.25, 2.75], 0.75,
    ['squat', 'squats', 'backsquat', 'kniebeuge', 'kniebeugen', 'kniebeugehinten', 'nackenkniebeuge', 'tiefekniebeuge', 'tiefekniebeugen']),
  deadlift: lift('Deadlift', [1, 1.25, 1.5, 1.75, 2, 2.5, 3], 0.75,
    ['deadlift', 'deadlifts', 'conventionaldeadlift', 'sumodeadlift', 'kreuzheben', 'sumokreuzheben']),
  ohp: lift('Overhead press', [0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.3], 0.6,
    ['ohp', 'overheadpress', 'militarypress', 'shoulderpress', 'standingpress', 'press', 'schulterdrucken',
      'uberkopfdrucken', 'militarydrucken', 'nackendrucken', 'frontdrucken']),
  row: lift('Barbell row', [0.5, 0.65, 0.8, 1, 1.2, 1.4, 1.6], 0.65,
    ['row', 'bentoverrow', 'pendlayrow', 'langhantelrudern', 'rudernvorgebeugt', 'vorgebeugtesrudern']),
  'front-squat': lift('Front squat', [0.6, 0.85, 1.05, 1.25, 1.5, 1.85, 2.2], 0.75,
    ['frontsquat', 'frontkniebeuge', 'frontkniebeugen']),
  rdl: lift('Romanian deadlift', [0.6, 0.85, 1.1, 1.4, 1.7, 2, 2.4], 0.75,
    ['rdl', 'romaniandeadlift', 'rumanischeskreuzheben', 'stifflegdeadlift', 'kreuzhebengestreckt', 'gestrecktekreuzheben']),
  'incline-bench': lift('Incline bench press', [0.4, 0.6, 0.85, 1.05, 1.25, 1.5, 1.7], 0.6,
    ['inclinebench', 'inclinebenchpress', 'schragbankdrucken', 'schragbank']),
  'hip-thrust': lift('Hip thrust', [0.75, 1, 1.5, 2, 2.5, 3, 3.5], 0.8,
    ['hipthrust', 'hipthrusts', 'huftstoss', 'huftheben']),
  'leg-press': lift('Leg press', [1, 1.5, 2, 2.75, 3.5, 4.25, 5], 0.8,
    ['legpress', 'beinpresse', 'fusspresse']),
};

// Words that do not change which lift it is (equipment for the default barbell version, filler words).
const FILLER = new Set(['barbell', 'langhantel', 'lh', 'bb', 'the', 'with', 'mit', 'am', 'an', 'der', 'die', 'das', 'flat',
  'conventional', 'standing', 'stehend', 'klassisch', 'classic']);

// Another implement has another strength standard: such a name never ranks, also not as a "typo" of the barbell lift.
// Checked on the normalized words: kh… / db… / kb… (also glued, "KHBankdrücken"), SZ bar, cable, Smith machine.
const OTHER_WORD = /(^| )(kh|db|kb)|(^| )(sz|cable|smith|multipresse|latrudern)( |$)|kabel/;
const OTHER_ANYWHERE = /kurzhantel|dumb?bell|kettlebell/;
// Words that make it another lift with its own (or no) standard: "French Press" is a triceps exercise, "Decline"/"Negativ"
// bench is not incline bench, "Hack Squat" is a machine. Without this rule the typo tolerance would rank them as barbell lifts.
const OTHER_LIFT = /french|decline|negativ|hack|skull|goblet|zercher|sissy|bulgar|landmine|jefferson/;
// Barbell spellings that must be exact: as fuzzy aliases they would also catch other lifts ("Latrudern").
const EXACT_ONLY = { lhrudern: 'row', bbrudern: 'row' };

/** Lower case, umlauts/ß/accents folded (ä = ae = a), punctuation → spaces, filler words dropped. */
export function normalizeName(name, { keepFiller = false } = {}) {
  return String(name ?? '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => w && (keepFiller || !FILLER.has(w))).join(' ');
}
const compact = (name, opts) => normalizeName(name, opts).replace(/ /g, '');

const ALIASES = Object.entries(STANDARDS).flatMap(([id, s]) => s.aliases.map((a) => [compact(a, { keepFiller: true }), id]));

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

/** The standard of an exercise name ({ id, label, … }) or null. Exact alias first, then small typos (unambiguous only). */
export function matchStandard(name) {
  const key = compact(name);
  if (!key) return null;
  const words = normalizeName(name, { keepFiller: true });
  const glued = words.replace(/ /g, '');
  if (OTHER_WORD.test(words) || OTHER_ANYWHERE.test(glued) || OTHER_LIFT.test(glued)) return null;
  const raw = words.replace(/ /g, ''); // e.g. "Langhantel-Rudern" = alias langhantelrudern
  if (EXACT_ONLY[raw]) return { id: EXACT_ONLY[raw], ...STANDARDS[EXACT_ONLY[raw]] };
  const exact = ALIASES.find(([a]) => a === key || a === raw);
  if (exact) return { id: exact[1], ...STANDARDS[exact[1]] };
  const allowed = key.length >= 9 ? 2 : key.length >= 5 ? 1 : 0;
  if (!allowed) return null;
  let best = Infinity;
  let ids = new Set();
  for (const [alias, id] of ALIASES) {
    if (Math.abs(alias.length - key.length) > allowed) continue;
    const d = distance(key, alias);
    if (d < best) { best = d; ids = new Set([id]); } else if (d === best) ids.add(id);
  }
  if (best > allowed || ids.size !== 1) return null;
  const [id] = ids;
  return { id, ...STANDARDS[id] };
}

/** 7 ratios (Bronze … Grandmaster) for a standard and sex. */
export function thresholdsFor(id, sex) {
  const s = STANDARDS[id];
  if (!s) return null;
  return sex === 'female' ? s.male.map((v) => Math.round(v * s.femaleFactor * 100) / 100) : [...s.male];
}
