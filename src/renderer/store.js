// Application state shared between views.

const api = window.pipewired;

export const store = {
  info: null,
  state: null, // settings/tweaks as configured on disk
  status: null, // live status of the running PipeWire
  pending: { settings: {}, tweaks: {} },
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emit(what) {
  for (const fn of listeners) fn(what);
}

export async function loadState() {
  store.state = await api.getState();
  // Changes that are already so on disk (after an undo, say) aren't pending any more.
  for (const [id, v] of Object.entries(store.pending.settings)) {
    if (isCurrent(setting(id), v)) delete store.pending.settings[id];
  }
  for (const [id, v] of Object.entries(store.pending.tweaks)) {
    const t = tweak(id);
    if (v === t.enabled && !(v && t.outdated)) delete store.pending.tweaks[id];
  }
  emit('state');
}

let statusTimer = null;
export async function loadStatus() {
  try {
    store.status = await api.getStatus();
  } catch {
    store.status = null;
  }
  emit('status');
}
export function startStatusPolling() {
  clearInterval(statusTimer);
  statusTimer = setInterval(() => {
    if (!document.hidden) loadStatus();
  }, 5000);
}

export function setting(id) {
  return store.state && store.state.settings.find((s) => s.id === id);
}
export function tweak(id) {
  return store.state && store.state.tweaks.find((t) => t.id === id);
}

/** The value the UI should show: pending change if any, else what's configured. */
export function shownValue(id) {
  const s = setting(id);
  if (!s) return undefined;
  if (Object.prototype.hasOwnProperty.call(store.pending.settings, id)) {
    const v = store.pending.settings[id];
    return v === null ? s.systemDefault : v;
  }
  return s.value;
}
/**
 * The rates PipeWire may switch between. While nobody has set that list, it's just the main rate,
 * whatever that is.
 */
export function shownRates() {
  const s = setting('allowedRates');
  const pending = store.pending.settings.allowedRates;
  const set = pending === undefined ? s.source : pending === null ? s.systemDefined : true;
  return set ? shownValue('allowedRates') : [shownValue('rate')];
}
export function shownTweak(id) {
  const t = tweak(id);
  if (Object.prototype.hasOwnProperty.call(store.pending.tweaks, id)) return store.pending.tweaks[id];
  return t ? t.enabled : false;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether `value` (null: reset) is what's configured already. */
function isCurrent(s, value) {
  return value === null ? !s.userDefined : same(value, s.value);
}

export function setPendingSetting(id, value) {
  if (isCurrent(setting(id), value)) delete store.pending.settings[id];
  else store.pending.settings[id] = value;
  emit('pending');
}
export function setPendingTweak(id, value) {
  const t = tweak(id);
  if (value === t.enabled) delete store.pending.tweaks[id];
  else store.pending.tweaks[id] = value;
  emit('pending');
}
/** Rewrite a tweak's files as this version of Pipewired has them. */
export function updateTweak(id) {
  store.pending.tweaks[id] = true;
  emit('pending');
}
export function pendingCount() {
  return Object.keys(store.pending.settings).length + Object.keys(store.pending.tweaks).length;
}
export function clearPending() {
  store.pending = { settings: {}, tweaks: {} };
  emit('pending');
}
