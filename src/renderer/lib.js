// Small DOM + formatting helpers shared by all views.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}

/** Replace an element's children; null/false children are skipped. */
export function fill(el, ...children) {
  el.textContent = '';
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

// Stroke icons, 24x24 viewBox.
const ICONS = {
  wave: '<path d="M2 12h2l2-6 3 14 3-16 3 12 2-4h5"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17.5v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  bluetooth: '<path d="M7 7l10 10-5 4V3l5 4L7 17"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
};

export function icon(name, size = 18) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  return span;
}

/* ---------- formatting ---------- */

export function fmtRate(r) {
  if (r === null || r === undefined || r === '') return '—';
  const k = Number(r) / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)} kHz`;
}

export function fmtMs(quantum, rate) {
  if (!quantum || !rate) return '';
  const ms = (quantum / rate) * 1000;
  return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
}

export function fmtValue(setting, v) {
  if (v === null || v === undefined) return '—';
  switch (setting && setting.type) {
    case 'bool':
      return v ? 'On' : 'Off';
    case 'rates':
      return Array.isArray(v) ? v.map(fmtRate).join(', ') : String(v);
    case 'enum':
      if (setting.id === 'rate') return fmtRate(v);
      return `${v} samples`;
    default:
      if (typeof v === 'boolean') return v ? 'On' : 'Off';
      return Array.isArray(v) ? v.join(', ') : String(v);
  }
}

export function shortPath(p, home) {
  if (!p) return '';
  if (home && p.startsWith(home + '/')) return '~' + p.slice(home.length);
  return p;
}

export function timeAgo(iso) {
  const d = new Date(iso);
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return d.toLocaleDateString();
}

/* ---------- toasts ---------- */

export function toast(message, { kind = 'info', action, timeout = 6000 } = {}) {
  const root = document.getElementById('toasts');
  const el = h(
    'div',
    { class: `toast toast-${kind}` },
    icon(kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'info'),
    h('div', { class: 'toast-msg' }, message),
    action ? h('button', { class: 'btn btn-ghost btn-sm', onclick: () => { close(); action.run(); } }, action.label) : null,
    h('button', { class: 'icon-btn', title: 'Dismiss', onclick: () => close() }, icon('x', 16)),
  );
  function close() {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 200);
  }
  root.appendChild(el);
  if (timeout) setTimeout(close, timeout);
  return close;
}

/* ---------- modal ---------- */

export function modal({ title, subtitle, body, footer, wide = false, onClose }) {
  const root = document.getElementById('modal-root');
  const before = document.activeElement;
  const close = () => {
    if (overlay.classList.contains('leaving')) return;
    overlay.classList.add('leaving');
    setTimeout(() => overlay.remove(), 180);
    document.removeEventListener('keydown', onKey);
    if (before && before.isConnected) before.focus({ preventScroll: true });
    if (onClose) onClose();
  };
  const onKey = (e) => {
    const top = [...root.children].filter((o) => !o.classList.contains('leaving')).pop();
    if (e.key === 'Escape' && top === overlay && !overlay.dataset.busy) close();
  };
  const overlay = h(
    'div',
    { class: 'overlay', onmousedown: (e) => { if (e.target === overlay && !overlay.dataset.busy) close(); } },
    h(
      'div',
      { class: `modal ${wide ? 'modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', tabindex: -1 },
      h(
        'header',
        { class: 'modal-head' },
        h('div', null, h('h2', null, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
        h('button', { class: 'icon-btn', title: 'Close', onclick: () => { if (!overlay.dataset.busy) close(); } }, icon('x')),
      ),
      h('div', { class: 'modal-body' }, body),
      footer ? h('footer', { class: 'modal-foot' }, footer) : null,
    ),
  );
  document.addEventListener('keydown', onKey);
  root.appendChild(overlay);
  // Or Enter would press the button that opened this once more.
  overlay.firstElementChild.focus();
  return { close, overlay, setBusy: (b) => { if (b) overlay.dataset.busy = '1'; else delete overlay.dataset.busy; } };
}

export function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      m.close();
      resolve(v);
    };
    const m = modal({
      title,
      body: h('p', { class: 'lead' }, message),
      footer: [
        h('button', { class: 'btn btn-ghost', onclick: () => finish(false) }, cancelLabel),
        h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => finish(true) }, confirmLabel),
      ],
      onClose: () => finish(false),
    });
  });
}
