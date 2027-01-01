// Builds js/modules/ranks/pro-data.js (aggregates only, no names) from the public OpenIPF data.
// Usage: node scripts/build-pro-data.mjs data/raw/opl/<dir>/openipf-<date>-<rev>.csv
// Downloads, filters and limits: docs/pro-benchmark.md. No dependencies.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MIN_N = 20;
const SINCE = '2022-01-01';
const SINCE_LONG = '2018-01-01'; // used for all groups if more than MAX_SMALL groups are below MIN_N since SINCE
const MAX_SMALL = 2;
const ALL_BIN_KG = 2.5; // lifts of the competitor group are rounded to this, which keeps the file small
const CLASSES = { male: [59, 66, 74, 83, 93, 105, 120], female: [47, 52, 57, 63, 69, 76, 84] };
/** One CSV line (RFC 4180 quoting; the dataset has no line breaks inside a field). */
export function parseCsvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const fields = [''];
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch !== '"') fields[fields.length - 1] += ch;
      else if (line[i + 1] === '"') { fields[fields.length - 1] += '"'; i += 1; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') fields.push('');
    else fields[fields.length - 1] += ch;
  }
  return fields;
}

const histogram = (values) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0] - b[0]);
};
// ---------- powerlifting ----------

/** Name of the first filter a row fails, or null. pool 'all' takes every federation and division. */
function rejects(r, since, pool) {
  const elite = pool === 'elite';
  if (elite && r.Federation !== 'IPF') return 'federation';
  if (r.Event !== 'SBD') return 'event';
  if (r.Equipment !== 'Raw') return 'equipment';
  if (elite && r.Division !== 'Open') return 'division';
  if (!/^[1-9]\d*$/.test(r.Place)) return 'place'; // DQ, DD, NS and guest lifters (G) are out
  if (r.Sanctioned === 'No') return 'sanctioned';
  if (r.Sex !== 'M' && r.Sex !== 'F') return 'sex';
  if (![r.BodyweightKg, r.Best3SquatKg, r.Best3BenchKg, r.Best3DeadliftKg].every((v) => Number(v) > 0)) return 'values';
  if (!(r.Date >= since)) return 'date';
  return null;
}

/** pool: 'elite' (IPF-hosted, Open) or 'all' competitors; binKg > 0 rounds the lifts in the histograms to that step. */
export function powerliftingCollector({ since, pool = 'elite', binKg = 0 }) {
  const bin = (kg) => (binKg > 0 ? Math.round(kg / binKg) * binKg : kg);
  const lifters = new Map(); // name + sex -> the most recent qualifying result
  const dropped = {};
  return {
    add(r) {
      const why = rejects(r, since, pool);
      if (why) { dropped[why] = (dropped[why] ?? 0) + 1; return; }
      const next = { sex: r.Sex === 'M' ? 'male' : 'female', date: r.Date, bw: Number(r.BodyweightKg),
        squat: Number(r.Best3SquatKg), bench: Number(r.Best3BenchKg), deadlift: Number(r.Best3DeadliftKg) };
      const key = `${r.Sex}|${r.Name}`;
      const old = lifters.get(key);
      // two results on the same day: the higher total, so the order of the file does not matter
      const total = (x) => x.squat + x.bench + x.deadlift;
      if (!old || next.date > old.date || (next.date === old.date && total(next) > total(old))) lifters.set(key, next);
    },
    result() {
      const all = [...lifters.values()];
      const groups = (sex) => {
        const limits = CLASSES[sex];
        const word = sex === 'male' ? 'Men' : 'Women';
        const prefix = sex === 'male' ? 'm' : 'f';
        const own = all.filter((l) => l.sex === sex);
        return [...limits, null].map((maxKg, i) => {
          const min = i === 0 ? 0 : limits[i - 1];
          const members = own.filter((l) => l.bw > min && (maxKg === null || l.bw <= maxKg));
          return {
            id: maxKg === null ? `${prefix}${min}plus` : `${prefix}${maxKg}`,
            label: maxKg === null ? `${word} over ${min} kg` : `${word} up to ${maxKg} kg`,
            maxKg,
            n: members.length,
            squat: histogram(members.map((l) => bin(l.squat))),
            bench: histogram(members.map((l) => bin(l.bench))),
            deadlift: histogram(members.map((l) => bin(l.deadlift))),
          };
        });
      };
      const to = all.reduce((d, l) => (d === null || l.date > d ? l.date : d), null);
      return { male: groups('male'), female: groups('female'), dropped, to };
    },
  };
}

/** The short period, unless too many of its groups are too small. */
export function pickPeriod(short, long) {
  const small = [...short.male, ...short.female].filter((g) => g.n < MIN_N).length;
  return small > MAX_SMALL ? long : short;
}

// ---------- output ----------

/** PRO_DATA from the collected groups. */
export function buildData({ date, revision, since, elite, all }) {
  const opl = {
    id: 'opl',
    title: 'OpenPowerlifting, OpenIPF data',
    url: 'https://openpowerlifting.gitlab.io/opl-csv/bulk-csv.html',
    licence: 'Public domain',
    licenceUrl: 'https://openpowerlifting.gitlab.io/opl-csv/',
    attribution: 'This page uses data from the OpenPowerlifting project, https://www.openpowerlifting.org.',
    version: `${date}, revision ${revision}`,
    from: since,
    to: elite.to,
    filter: `IPF-hosted meets since ${since}: squat-bench-deadlift, raw, Open division, placed, sanctioned. One result per lifter (the most recent meet).`,
  };
  const sources = {
    opl,
    oplAll: {
      ...opl,
      id: 'oplAll',
      title: 'OpenPowerlifting, OpenIPF data (all competitors)',
      from: SINCE,
      to: all.to,
      filter: `Meets of all federations in the data (the IPF and its members) since ${SINCE}: squat-bench-deadlift, raw, all age groups and divisions, placed, sanctioned. Includes the elite lifters. One result per lifter (the most recent meet), lifts rounded to ${ALL_BIN_KG} kg.`,
    },
  };
  return {
    generated: new Date().toISOString().slice(0, 10),
    sources,
    powerlifting: { male: elite.male, female: elite.female },
    powerliftingAll: { male: all.male, female: all.female },
  };
}

export function renderModule(data) {
  return `// Generated by scripts/build-pro-data.mjs - do not edit. Aggregates only, no athlete names.
// Sources, licences and filters: PRO_DATA.sources and docs/pro-benchmark.md.
export const PRO_DATA = ${JSON.stringify(data)};
`;
}

// ---------- command line ----------

async function eachRow(file, fn) {
  let head = null;
  for await (const line of readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    if (!line) continue;
    const fields = parseCsvLine(line.replace(/^\uFEFF/, ''));
    if (!head) head = fields;
    else fn(Object.fromEntries(head.map((h, i) => [h, fields[i] ?? ''])));
  }
}

async function main([oplFile]) {
  if (!oplFile) throw new Error('usage: node scripts/build-pro-data.mjs <openipf.csv>');
  const rev = /openipf-(\d{4}-\d{2}-\d{2})-([0-9a-f]+)\.csv$/.exec(oplFile);
  if (!rev) throw new Error('the OpenIPF file keeps its original name openipf-<date>-<revision>.csv');

  const short = powerliftingCollector({ since: SINCE });
  const long = powerliftingCollector({ since: SINCE_LONG });
  const competitors = powerliftingCollector({ since: SINCE, pool: 'all', binKg: ALL_BIN_KG });
  let oplRows = 0;
  await eachRow(oplFile, (r) => { oplRows += 1; short.add(r); long.add(r); competitors.add(r); });
  const shortResult = short.result();
  const elite = pickPeriod(shortResult, long.result());
  const since = elite === shortResult ? SINCE : SINCE_LONG;
  const all = competitors.result();

  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js', 'modules', 'ranks', 'pro-data.js');
  const text = renderModule(buildData({ date: rev[1], revision: rev[2], since, elite, all }));
  fs.writeFileSync(out, text);

  console.log(`OpenIPF rows ${oplRows}`);
  for (const [name, from, res] of [['elite', since, elite], ['all competitors', SINCE, all]]) {
    const groups = [...res.male, ...res.female];
    console.log(`${name}: ${groups.reduce((n, g) => n + g.n, 0)} lifters, ${from} to ${res.to}, dropped (first failing filter):`, res.dropped);
    for (const g of groups) console.log(`  ${g.label}: n=${g.n}`);
  }
  console.log(`wrote ${out} (${(Buffer.byteLength(text) / 1024).toFixed(1)} KB)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main(process.argv.slice(2));
