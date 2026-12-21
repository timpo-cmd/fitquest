// Line chart of one value over time as plain SVG (no library). Owner: Rank Developer.
// Readable without touching it: value axis, date axis, the last value written next to its point. Tapping, or the arrow
// keys while the chart has the focus, picks another training day. One Tab stop, however many days there are.
const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 200;
const PAD = { left: 44, right: 18, top: 26, bottom: 28 };
const DOTS_UP_TO = 45; // more days than this: only the line, the last and the picked point

function el(tag, attrs, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

/** 2–5 round axis values that lie around lo … hi. A flat series gets room above and below. */
export function niceTicks(lo, hi) {
  if (hi - lo < 1e-9) { const room = Math.max(1, Math.abs(hi) * 0.1); lo = Math.max(0, lo - room); hi += room; }
  const raw = (hi - lo) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw - 1e-9);
  const from = Math.floor(lo / step + 1e-9);
  const to = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}

const dayNumber = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };

/** Which days get a label on the date axis: first and last, and the one nearest to the middle if there is room around it. */
export function dateLabels(xs, minGap) {
  const last = xs.length - 1;
  if (last <= 0) return [0];
  if (xs[last] - xs[0] < minGap) return [last];
  const mid = (xs[0] + xs[last]) / 2;
  const i = xs.reduce((b, x, j) => (Math.abs(x - mid) < Math.abs(xs[b] - mid) ? j : b), 0);
  return xs[i] - xs[0] >= minGap && xs[last] - xs[i] >= minGap ? [0, i, last] : [0, last];
}

/**
 * points: [{ date: 'YYYY-MM-DD', value }] oldest first, at least one.
 * axis(value) = short text for the value axis, text(value) = value with its unit, title = accessible name.
 */
export function progressChart(ui, points, { title, axis, text }) {
  const last = points.length - 1;
  const years = points[0].date.slice(0, 4) !== points[last].date.slice(0, 4);
  const short = (key) => ui.fmtDate(key, { day: 'numeric', month: 'short', ...(years ? { year: '2-digit' } : {}) });
  const long = (key) => ui.fmtDate(key, { day: 'numeric', month: 'short', year: 'numeric' });
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const days = points.map((p) => dayNumber(p.date));

  const readDate = ui.h('span', { class: 'ranks-chart__date' });
  const readValue = ui.h('strong', { class: 'ranks-chart__value' });
  const svg = el('svg', { class: 'ranks-chart__svg', role: 'slider', tabindex: 0, 'aria-label': title,
    'aria-valuemin': 1, 'aria-valuemax': points.length });
  const box = ui.h('div', { class: 'ranks-chart' }, ui.h('p', { class: 'ranks-chart__readout' }, readDate, readValue), svg);

  let width = 0;
  let picked = last;
  let xs = [];
  let ys = [];
  let marker = null;
  let guide = null;

  function pick(i) {
    picked = Math.max(0, Math.min(last, i));
    const p = points[picked];
    readDate.textContent = picked === last ? `Latest · ${long(p.date)}` : long(p.date);
    readValue.textContent = text(p.value);
    svg.setAttribute('aria-valuenow', picked + 1);
    svg.setAttribute('aria-valuetext', `${long(p.date)}: ${text(p.value)}`);
    marker.setAttribute('cx', xs[picked]);
    marker.setAttribute('cy', ys[picked]);
    guide.setAttribute('x1', xs[picked]);
    guide.setAttribute('x2', xs[picked]);
  }

  /** Drawn in real pixels, so the text has the same size on a phone and on a desktop. */
  function draw(w) {
    width = w;
    const right = w - PAD.right;
    const bottom = HEIGHT - PAD.bottom;
    const lo = ticks[0];
    const hi = ticks.at(-1);
    const span = days[last] - days[0];
    const x0 = PAD.left + 10;
    xs = days.map((d) => (span ? x0 + ((d - days[0]) / span) * (right - x0) : (PAD.left + right) / 2));
    ys = values.map((v) => PAD.top + (1 - (v - lo) / (hi - lo)) * (bottom - PAD.top));

    ui.clear(svg);
    svg.setAttribute('viewBox', `0 0 ${w} ${HEIGHT}`);
    for (const v of ticks) {
      const y = PAD.top + (1 - (v - lo) / (hi - lo)) * (bottom - PAD.top);
      svg.append(el('line', { x1: PAD.left, x2: right, y1: y, y2: y, class: 'ranks-chart__grid' }),
        el('text', { x: PAD.left - 8, y: y + 4, 'text-anchor': 'end', class: 'ranks-chart__axis' }, axis(v)));
    }
    for (const i of dateLabels(xs, years ? 74 : 56)) {
      const anchor = last === 0 ? 'middle' : i === last ? 'end' : i === 0 ? 'start' : 'middle';
      const x = last === 0 || anchor === 'middle' ? xs[i] : i === last ? w - 2 : PAD.left;
      svg.append(el('text', { x, y: HEIGHT - 8, 'text-anchor': anchor, class: 'ranks-chart__axis ranks-chart__axis--date' }, short(points[i].date)));
    }
    guide = el('line', { y1: PAD.top, y2: bottom, class: 'ranks-chart__guide' });
    svg.append(guide);
    if (last > 0) svg.append(el('polyline', { points: xs.map((x, i) => `${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' '), class: 'ranks-chart__line' }));
    points.forEach((p, i) => {
      if (points.length <= DOTS_UP_TO || i === last) svg.append(el('circle', { cx: xs[i], cy: ys[i], r: 4, class: 'ranks-chart__dot' }));
    });
    marker = el('circle', { r: 6, class: 'ranks-chart__marker' });
    svg.append(marker);
    // the last value beside its point, on the side the line does not come from
    const below = last > 0 && values[last] < values[last - 1] && ys[last] + 20 < bottom;
    svg.append(el('text', { x: last === 0 ? xs[0] : w - 2, y: ys[last] + (below ? 20 : -11), 'text-anchor': last === 0 ? 'middle' : 'end',
      class: 'ranks-chart__last' }, text(values[last])));
    pick(picked);
  }

  const nearest = (ev) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * width;
    pick(xs.reduce((b, v, i) => (Math.abs(v - x) < Math.abs(xs[b] - x) ? i : b), 0));
  };
  svg.addEventListener('pointerdown', nearest);
  svg.addEventListener('pointermove', nearest);
  svg.addEventListener('keydown', (ev) => {
    const to = { ArrowLeft: picked - 1, ArrowDown: picked - 1, ArrowRight: picked + 1, ArrowUp: picked + 1, PageDown: picked - 10, PageUp: picked + 10, Home: 0, End: last }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    pick(to);
  });

  draw(320);
  if (globalThis.ResizeObserver) {
    const watch = new ResizeObserver(() => {
      const w = Math.round(svg.clientWidth);
      if (w && w !== width) draw(w);
    });
    watch.observe(svg);
  }
  return box;
}
