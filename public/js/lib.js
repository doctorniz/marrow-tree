// Small DOM, API and UI helpers shared by every view.

/** h('div.card#main', { on: { click }, title: 'x' }, child, 'text', [more]) */
export function h(tag, props, ...children) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    if (props != null) children.unshift(props);
    props = {};
  }
  const [name, ...rest] = tag.split(/(?=[.#])/);
  const el = SVG_TAGS.has(name) ? document.createElementNS(SVG_NS, name) : document.createElement(name || 'div');
  for (const part of rest) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'on') for (const [ev, fn] of Object.entries(value)) el.addEventListener(ev, fn);
    else if (key === 'class') String(value).split(/\s+/).filter(Boolean).forEach((c) => el.classList.add(c));
    else if (key === 'style') Object.assign(el.style, value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'ref') value(el);
    else if (key in el && !SVG_TAGS.has(name) && key !== 'list' && key !== 'form') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'g', 'circle', 'line', 'rect', 'polyline']);

/** Like el.append(), but skips null/false/undefined and flattens arrays. */
export function add(el, ...children) {
  append(el, children);
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// ---------------------------------------------------------------- icons

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  x: 'M18 6 6 18M6 6l12 12',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3',
  tree: 'M12 22v-7M12 15l-4-3M12 15l4-3M12 3a5 5 0 0 0-5 5 4 4 0 0 0-1 7h12a4 4 0 0 0-1-7 5 5 0 0 0-5-5z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z',
  globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3M11 8v6M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3M8 11h6',
  fit: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z',
  back: 'M19 12H5M12 19l-7-7 7-7',
  chevronUp: 'M18 15l-6-6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronLeft: 'M15 18l-6-6 6-6',
  chevronRight: 'M9 18l6-6-6-6',
  star: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2L7 14.2 2 9.3l6.9-1z',
  copy: 'M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 16v-4M12 8h.01',
  help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  check: 'M20 6 9 17l-5-5',
  menu: 'M3 6h18M3 12h18M3 18h18',
};

export function icon(name, size = 18) {
  return h('svg', {
    class: 'icon', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  }, h('path', { d: ICONS[name] || ICONS.info }));
}

// ---------------------------------------------------------------- API

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(method, path, body) {
  const opts = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'marrow-tree' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && data?.locked) window.dispatchEvent(new CustomEvent('mt:locked'));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`, data);
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  patch: (p, b = {}) => request('PATCH', p, b),
  del: (p, b) => request('DELETE', p, b),
};

// ---------------------------------------------------------------- toasts

let toastHost;
export function toast(message, { type = 'info', timeout = 3500 } = {}) {
  if (!toastHost) {
    toastHost = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const el = h(`div.toast.toast-${type}`, icon(type === 'error' ? 'info' : 'check', 16), h('span', message));
  toastHost.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, timeout);
}

export function showError(err) {
  toast(err?.message || 'Something went wrong.', { type: 'error', timeout: 5000 });
}

// ---------------------------------------------------------------- modals

const openModals = [];

/** Open a dialog. `content` is a node or a function (close) => node. Returns { close, el }. */
export function modal({ title, content, wide = false, className = '', onClose } = {}) {
  const previouslyFocused = document.activeElement;
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    backdrop.classList.remove('show');
    openModals.splice(openModals.indexOf(api_), 1);
    setTimeout(() => backdrop.remove(), 200);
    document.removeEventListener('keydown', onKey, true);
    if (!openModals.length) document.body.classList.remove('modal-open');
    previouslyFocused?.focus?.();
    onClose?.(result);
  };
  const onKey = (e) => {
    if (openModals[openModals.length - 1] !== api_) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
    if (e.key === 'Tab') trapFocus(e, dialog);
  };
  const body = typeof content === 'function' ? content(close) : content;
  const dialog = h(`div.modal${wide ? '.modal-wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog', class: className },
    title && h('header.modal-head',
      h('h2', title),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Close', on: { click: () => close() } }, icon('x'))),
    h('div.modal-body', body));
  const backdrop = h('div.modal-backdrop', {
    on: { mousedown: (e) => { if (e.target === backdrop) close(); } },
  }, dialog);
  document.body.append(backdrop);
  document.body.classList.add('modal-open');
  document.addEventListener('keydown', onKey, true);
  const api_ = { close, el: dialog };
  openModals.push(api_);
  requestAnimationFrame(() => {
    backdrop.classList.add('show');
    const auto = dialog.querySelector('[autofocus]') || dialog.querySelector('input:not([type=hidden]), textarea, select, button.btn');
    auto?.focus();
  });
  return api_;
}

function trapFocus(e, root) {
  const items = [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal({
      title,
      onClose: () => { if (!answered) resolve(false); },
      content: (close) => h('div',
        h('p.muted', message),
        h('div.modal-actions',
          h('button.btn.btn-ghost', { type: 'button', on: { click: () => close() } }, 'Cancel'),
          h(`button.btn${danger ? '.btn-danger' : '.btn-primary'}`, {
            type: 'button', autofocus: true,
            on: { click: () => { answered = true; resolve(true); close(); } },
          }, confirmLabel))),
    });
    return m;
  });
}

// ---------------------------------------------------------------- formatting

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(text) {
  const t = String(text || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] || m[2]} ${m[1]}`;
  m = /^(\d{4})-(\d{2})$/.exec(t);
  if (m) return `${MONTHS[Number(m[2]) - 1] || m[2]} ${m[1]}`;
  return t;
}

export function yearOf(text) {
  const m = /(\d{4})/.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}

export function displayName(p, { full = false } = {}) {
  if (!p) return 'Unknown';
  if (p.private) return 'Private';
  const given = p.given_names || '';
  const first = full ? given : given.split(' ')[0] || '';
  const name = [first, p.surname].filter(Boolean).join(' ');
  return name || p.nickname || 'Unnamed';
}

export function lifeSpan(p) {
  if (!p || p.private) return '';
  const b = yearOf(p.birth_date);
  const d = yearOf(p.death_date);
  if (b && d) return `${b} – ${d}`;
  if (b && !p.is_living) return `${b} – ?`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return p.is_living ? '' : 'Deceased';
}

export function initials(p) {
  if (!p || p.private) return '';
  const parts = [p.given_names?.split(' ')[0], p.surname].filter(Boolean);
  if (!parts.length && p.nickname) parts.push(p.nickname);
  return parts.map((s) => s[0]).join('').slice(0, 2).toUpperCase() || '?';
}

function hue(p) {
  const s = `${p.given_names || ''}${p.surname || ''}${p.id}`;
  let x = 0;
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) % 360;
  return x;
}

export function avatar(p, size = 'md') {
  if (p?.private) return h(`span.avatar.avatar-${size}.avatar-private`, { 'aria-hidden': 'true' }, icon('lock', size === 'xl' ? 36 : 16));
  if (p?.photo) return h(`span.avatar.avatar-${size}`, h('img', { src: p.photo, alt: '', loading: 'lazy', draggable: false }));
  const el = h(`span.avatar.avatar-${size}.avatar-initials`, { 'aria-hidden': 'true' }, initials(p));
  el.style.setProperty('--h', hue(p || { id: 0 }));
  return el;
}

export function visibilityBadge(v) {
  return v === 'public'
    ? h('span.badge.badge-public', { title: 'Anyone who can view this tree can see this' }, icon('globe', 13), 'Public')
    : h('span.badge.badge-family', { title: 'Only signed-in family members can see this' }, icon('lock', 13), 'Family only');
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function field(label, input, hint) {
  const id = input.id || `f-${Math.random().toString(36).slice(2, 8)}`;
  input.id = id;
  return h('div.field', h('label', { for: id }, label), input, hint && h('p.hint', hint));
}

export function busy(button, promiseFn) {
  return async (...args) => {
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('is-busy');
    try {
      return await promiseFn(...args);
    } finally {
      button.disabled = false;
      button.classList.remove('is-busy');
    }
  };
}
