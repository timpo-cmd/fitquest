// Ranks: loads the artwork of the muscle map when it is needed, only the figure that is shown (~80 KB each). Owner: Rank Developer.
const FILES = { male: './muscle-art-male.js', female: './muscle-art-female.js' };
const loaded = {}; // sex → SVG markup
const loading = {}; // sex → promise of a load that is under way
const failures = { male: 0, female: 0 };

/** The SVG markup if it is loaded already, else null. */
export const figure = (sex) => loaded[sex] ?? null;

/**
 * Loads a figure once; resolves to its SVG markup, rejects if the file does not arrive. After a failure the next call asks
 * for another address (?retry=1, 2 …): some browsers remember a failed import() and would only repeat the error.
 */
export function loadFigure(sex, load = (address) => import(address)) {
  if (loaded[sex]) return Promise.resolve(loaded[sex]);
  loading[sex] ??= load(FILES[sex] + (failures[sex] ? `?retry=${failures[sex]}` : ''))
    .then((module) => { loaded[sex] = module.FIGURE; return module.FIGURE; }, (err) => { failures[sex] += 1; throw err; })
    .finally(() => { loading[sex] = null; });
  return loading[sex];
}
