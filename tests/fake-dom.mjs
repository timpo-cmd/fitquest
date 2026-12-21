// Minimal DOM stand-in for UI regression tests (no dependencies). Only what FitQuest's UI code uses.
// Like the real DOM, append(null) adds the text "null", so tests can catch that mistake.

class FakeNode {
  parentNode = null;
  childNodes = [];
  remove() {
    const siblings = this.parentNode?.childNodes;
    if (siblings) siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(value) { this.replaceChildren(String(value)); }
  append(...nodes) {
    for (const n of nodes) {
      const node = n instanceof FakeNode ? n : new FakeText(n);
      node.remove();
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const c of [...this.childNodes]) c.remove();
    this.append(...nodes);
  }
  contains(other) { return other === this || this.childNodes.some((c) => c.contains(other)); }
}

class FakeText extends FakeNode {
  constructor(text) { super(); this.text = String(text); }
  get textContent() { return this.text; }
  set textContent(value) { this.text = String(value); }
}

function matches(el, selector) {
  return selector.split(',').some((part) => {
    const m = /^([a-z0-9]*)((?:[#.][\w-]+)*)(?::not\(\.([\w-]+)\))?$/i.exec(part.trim());
    if (!m) return false;
    const [, tag, rest, not] = m;
    const classes = String(el.className).split(/\s+/);
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    if (not && classes.includes(not)) return false;
    return (rest.match(/[#.][\w-]+/g) ?? []).every((t) => (t[0] === '#' ? el.id === t.slice(1) : classes.includes(t.slice(1))));
  });
}

export class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.style = { setProperty() {} };
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.validity = { badInput: false };
  }
  get classList() {
    const all = () => String(this.className).split(/\s+/).filter(Boolean);
    return {
      contains: (c) => all().includes(c),
      toggle: (c, on = !all().includes(c)) => { this.className = [...all().filter((x) => x !== c), ...(on ? [c] : [])].join(' '); },
    };
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'id') this.id = String(value);
    if (name === 'class') this.className = String(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  get value() { return this._value ?? this.getAttribute('value') ?? ''; }
  set value(v) { this._value = String(v); }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  /** Fires an event that bubbles up to the root. Returns the listeners' return values (to await). */
  fire(type, props = {}) {
    const event = { type, target: this, preventDefault() {}, ...props };
    const results = [];
    for (let el = this; el; el = el.parentNode) for (const fn of [...(el.listeners?.get(type) ?? [])]) results.push(fn(event));
    return Promise.all(results);
  }
  click() {
    if (this.disabled) return Promise.resolve([]);
    if (this.getAttribute('type') === 'submit') {
      let form = this.parentNode;
      while (form && form.tagName !== 'FORM') form = form.parentNode;
      if (form) return form.fire('submit');
    }
    return this.fire('click');
  }
  focus() {}
  /** All elements below this one, in document order. */
  elements() {
    return this.childNodes.filter((c) => c instanceof FakeElement).flatMap((c) => [c, ...c.elements()]);
  }
  querySelectorAll(selector) { return this.elements().filter((el) => matches(el, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

export function fakeLocalStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

/** Puts a fresh document/window on globalThis, with the elements of index.html the app looks up. */
export function installDom({ hash = '' } = {}) {
  const body = new FakeElement('body');
  const document = {
    body,
    documentElement: new FakeElement('html'),
    activeElement: null,
    visibilityState: 'visible',
    hidden: false,
    title: '',
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_, tag) => new FakeElement(tag),
    createTextNode: (text) => new FakeText(text),
    querySelector: (s) => body.querySelector(s),
    getElementById: (id) => body.querySelector(`#${id}`),
    addEventListener() {},
    removeEventListener() {},
  };
  for (const id of ['settings-btn', 'screen', 'tabbar', 'fx', 'toasts', 'sheets']) {
    const el = new FakeElement(id === 'settings-btn' ? 'button' : 'div');
    el.setAttribute('id', id);
    body.append(el);
  }
  const globals = {
    Node: FakeNode,
    document,
    window: { addEventListener() {}, scrollTo() {}, scrollY: 0 },
    location: { hash, protocol: 'http:', hostname: 'test.invalid', reloads: 0, reload() { this.reloads += 1; } },
    history: { replaceState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: fakeLocalStorage(),
    navigator: {},
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return document;
}

// ---------- lookup helpers for tests ----------
export const byText = (root, tag, text) => root.querySelectorAll(tag).find((el) => el.textContent === text);
/** The input inside the ui.field() with this label. */
export function fieldInput(root, label) {
  const field = root.querySelectorAll('.fq-field').find((f) => f.childNodes[0].textContent === label);
  return field?.childNodes[1] ?? null;
}
export function type(input, value) {
  input.value = value;
  return input.fire('input');
}
