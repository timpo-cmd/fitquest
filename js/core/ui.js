// FitQuest shared UI components. Owner: Architect. Styles: css/components.css.
// Safety rule: user-provided text is always set via textContent (h() does that for strings).
// Never put user data into innerHTML. Inline style attributes are blocked by the CSP –
// use el.style.setProperty('--var', v) (CSSOM is allowed) or classes.

const $ = (sel, root = document) => root.querySelector(sel);

/** Element builder: h('div', { class: 'x', onClick: fn, dataset: {...}, style: {'--value': .5} }, 'text', child) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = Array.isArray(v) ? v.flat(Infinity).filter(Boolean).join(' ') : v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, String(val));
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v; // ONLY for trusted static markup (icons)
    else if (v === true) el.setAttribute(k, '');
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

// ---------- formatting / dates ----------
/** Local calendar day as 'YYYY-MM-DD' (the contract's "date" type). */
export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return todayKey(new Date(y, m - 1, d + n));
}
export function fmt(n, digits = 0) {
  return Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}
/** A 'YYYY-MM-DD' day for display, in the language of the app (English), not of the browser. */
export function fmtDate(key, options) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', options);
}
/** What a person typed into a number field → number; '' and anything else → NaN. A comma is a decimal sign.
 *  { whole: true } for fields that only take whole numbers (kcal, grams of a goal): there "2.000", "2'000", "2 000"
 *  and "2,000" are thousands separators, so "2.000" is 2000 and not 2. */
export function parseNumber(text, { whole = false } = {}) {
  const t = String(text ?? '').trim();
  if (whole && /^\d{1,3}([.,'’\u00a0\u202f ]\d{3})+$/.test(t)) return Number(t.replace(/\D/g, ''));
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) ? Number(t.replace(',', '.')) : NaN;
}
/** A number as the value of a text field: the decimal sign the rest of the app shows ("42,5" in German), no grouping. */
export function inputValue(n) {
  if (n == null || !Number.isFinite(Number(n))) return '';
  const s = String(Math.round(Number(n) * 100) / 100);
  return (1.5).toLocaleString().includes(',') ? s.replace('.', ',') : s;
}
export function fmtDuration(sec) {
  const s = Math.max(0, Math.round(sec)); const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

// ---------- motion ----------
/** True unless the user (system or in-app setting) asked for reduced motion. Check before any FX. */
export function motionAllowed() {
  return document.documentElement.dataset.reducedMotion !== 'true';
}

// ---------- components ----------
export function screenHead({ title, subtitle, actions }) {
  return h('header', { class: 'fq-screen-head' },
    h('div', {}, h('h1', {}, title), subtitle ? h('p', {}, subtitle) : null),
    actions ? h('div', { class: 'fq-card__actions' }, actions) : null);
}

export function card({ title, subtitle, actions, glow = false, class: cls } = {}, ...children) {
  const head = title || actions
    ? h('div', { class: 'fq-card__head' },
        h('div', {}, title ? h('div', { class: 'fq-card__title' }, title) : null,
          subtitle ? h('div', { class: 'fq-card__subtitle' }, subtitle) : null),
        actions ? h('div', { class: 'fq-card__actions' }, actions) : null)
    : null;
  return h('section', { class: ['fq-card', glow && 'fq-card--glow', cls] }, head, children);
}

export function button({ label, icon, variant, size, block, onClick, type = 'button', disabled, ariaLabel } = {}) {
  return h('button', {
    type, disabled, 'aria-label': ariaLabel,
    class: ['fq-btn', variant && `fq-btn--${variant}`, size && `fq-btn--${size}`, block && 'fq-btn--block'],
    onClick,
  }, icon ? h('span', { 'aria-hidden': 'true', html: icon }) : null, label);
}

/** Horizontal bar. Over-goal renders red. color: CSS value, e.g. 'var(--fq-macro-protein)'. */
export function progressBar({ label, value = 0, max = 1, unit = '', color } = {}) {
  const ratio = max > 0 ? value / max : 0;
  return h('div', {
    class: ['fq-progress', ratio > 1 && 'fq-progress--over'],
    style: { '--value': Math.min(1, Math.max(0, ratio)), ...(color ? { '--bar-color': color } : {}) },
    role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(value), 'aria-label': label,
  },
    label != null ? h('div', { class: 'fq-progress__label' }, h('span', {}, label), h('strong', {}, `${fmt(value)} / ${fmt(max)}${unit ? ' ' + unit : ''}`)) : null,
    h('div', { class: 'fq-progress__track' }, h('div', { class: 'fq-progress__fill' })));
}

export function ring({ value = 0, max = 1, size = 120, stroke = 10, label, center, color } = {}) {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r;
  const ratio = Math.min(1, Math.max(0, max > 0 ? value / max : 0));
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  for (const [cls, off] of [['fq-ring__track', 0], ['fq-ring__fill', c * (1 - ratio)]]) {
    const circle = document.createElementNS(ns, 'circle');
    Object.entries({ cx: size / 2, cy: size / 2, r, fill: 'none', 'stroke-width': stroke, 'stroke-linecap': 'round', class: cls,
      'stroke-dasharray': c, 'stroke-dashoffset': off }).forEach(([k, v]) => circle.setAttribute(k, v));
    svg.append(circle);
  }
  return h('div', { class: 'fq-ring', style: color ? { '--ring-color': color } : {}, role: 'img', 'aria-label': `${label ?? ''} ${fmt(value)} of ${fmt(max)}` },
    svg, h('div', { class: 'fq-ring__center' }, center ?? [h('div', { class: 'fq-ring__value' }, fmt(value)), label ? h('div', { class: 'fq-ring__label' }, label) : null]));
}

export function stat({ label, value, unit }) {
  return h('div', { class: 'fq-stat' }, h('div', { class: 'fq-stat__value' }, value, unit ? h('small', {}, unit) : null), h('div', { class: 'fq-stat__label' }, label));
}

export function list(items) { return h('ul', { class: 'fq-list' }, items); }
export function listItem({ title, meta, trail, lead, onClick } = {}) {
  return h('li', { class: 'fq-list-item', onClick },
    lead ?? null,
    h('div', { class: 'fq-list-item__main' }, h('div', { class: 'fq-list-item__title' }, title), meta ? h('div', { class: 'fq-list-item__meta' }, meta) : null),
    trail != null ? h('div', { class: 'fq-list-item__trail' }, trail) : null);
}

export function chip(text, { accent = false } = {}) { return h('span', { class: ['fq-chip', accent && 'fq-chip--accent'] }, text); }

export function segmented({ options, value, onChange, label }) {
  const root = h('div', { class: 'fq-segmented', role: 'group', 'aria-label': label });
  const render = (current) => {
    clear(root);
    for (const o of options) {
      root.append(h('button', { type: 'button', 'aria-pressed': String(o.value === current),
        onClick: () => { render(o.value); onChange?.(o.value); } }, o.label));
    }
  };
  render(value);
  return root;
}

export function field({ label, input }) {
  // a <label> around a button group would press its first button when the caption is tapped
  const tag = input?.getAttribute?.('role') === 'group' ? 'div' : 'label';
  return h(tag, { class: 'fq-field' }, h('span', { class: 'fq-field__label' }, label), input);
}
export function input(props = {}) { return h('input', { class: 'fq-input', ...props }); }
// A text field on purpose: type="number" drops a typed comma ("42,5" became 425). Read it with parseNumber().
export function numberInput(props = {}) { return h('input', { class: 'fq-input', inputmode: 'decimal', autocomplete: 'off', ...props, type: 'text' }); }

export function emptyState({ title, text, action }) {
  return h('div', { class: 'fq-empty' }, h('div', { class: 'fq-empty__title' }, title), text ? h('p', {}, text) : null, action ?? null);
}

export function toast(message, { variant, duration = 2600 } = {}) {
  const root = $('#toasts'); if (!root) return;
  const el = h('div', { class: ['fq-toast', variant && `fq-toast--${variant}`] }, message);
  root.append(el);
  setTimeout(() => el.remove(), duration);
}

/** For screen readers only: for a change that is already visible on the screen. */
export function announce(message) {
  const root = $('#toasts'); if (!root) return;
  const el = h('div', { class: 'visually-hidden' }, message);
  root.append(el);
  setTimeout(() => el.remove(), 5000);
}

/** Bottom sheet modal. content: Node or (close) => Node. Returns { close }. Esc/backdrop close it. */
export function sheet({ title, content, onClose }) {
  const root = $('#sheets');
  const prevFocus = document.activeElement;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose?.(); prevFocus?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === wrap) close(); }; // only the topmost sheet
  const body = typeof content === 'function' ? content(close) : content;
  const panel = h('div', { class: 'fq-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'fq-sheet__head' }, h('h2', {}, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onClick: close }, '✕')),
    body);
  const wrap = h('div', {}, h('div', { class: 'fq-sheet-backdrop', onClick: close }), panel);
  root.append(wrap);
  document.addEventListener('keydown', onKey);
  panel.querySelector('input, button:not(.icon-btn), select, textarea')?.focus();
  return { close };
}

export function confirmDialog({ title, text, confirmLabel = 'OK', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const s = sheet({
      title,
      onClose: () => { if (!answered) resolve(false); },
      content: h('div', { class: 'fq-form' }, h('p', {}, text),
        h('div', { class: 'fq-row' },
          button({ label: 'Cancel', variant: 'ghost', onClick: () => s.close() }),
          button({ label: confirmLabel, variant: danger ? 'danger' : 'primary', onClick: () => { answered = true; resolve(true); s.close(); } }))),
    });
  });
}

/** Placeholder screen used by the shell until a module implements its UI. */
export function placeholder({ title, owner, text }) {
  return [
    screenHead({ title, subtitle: text }),
    card({ glow: true }, emptyState({ title: `${title} is coming`, text: `This screen is owned by the ${owner}.`, action: h('span', { class: 'fq-placeholder-badge' }, 'placeholder') })),
  ];
}
