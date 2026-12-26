import { h, fill, icon, toast } from './lib.js';
import { openAbout } from './about.js';
import { store, subscribe, loadState, loadStatus, startStatusPolling, pendingCount, clearPending } from './store.js';
import { reviewPlan } from './review.js';
import * as audio from './views/audio.js';
import * as tweaks from './views/tweaks.js';
import * as files from './views/files.js';
import * as backups from './views/backups.js';

const api = window.pipewired;

const VIEWS = [
  { id: 'audio', label: 'Audio', icon: 'wave', mod: audio },
  { id: 'tweaks', label: 'Tweaks & fixes', icon: 'spark', mod: tweaks },
  { id: 'files', label: 'Config files', icon: 'file', mod: files },
  { id: 'backups', label: 'Backups', icon: 'history', mod: backups },
];

let current = 'audio';
let viewCtl = {};
const content = document.getElementById('view');
const scroller = document.getElementById('content');

function renderNav() {
  const nav = document.getElementById('nav');
  fill(nav, ...VIEWS.map((v) =>
      h(
        'button',
        { class: `nav-item ${v.id === current ? 'active' : ''}`, onclick: () => go(v.id) },
        icon(v.icon, 19),
        h('span', null, v.label),
        v.id === 'tweaks' && Object.keys(store.pending.tweaks).length + Object.keys(store.pending.settings).filter((k) => k.startsWith('bt')).length
          ? h('span', { class: 'nav-dot' })
          : null,
        v.id === 'audio' && Object.keys(store.pending.settings).filter((k) => !k.startsWith('bt')).length ? h('span', { class: 'nav-dot' }) : null,
      ),
    ),
  );
}

function renderStatusPill() {
  const el = document.getElementById('side-status');
  const st = store.status;
  const running = st && st.services && st.services.pipewire === 'active';
  const live = st && st.live;
  fill(el, h('span', { class: `dot ${running || live ? 'ok' : st ? 'bad' : ''}` }),
    h('span', null, running || live ? 'PipeWire running' : st ? 'PipeWire not running' : 'Checking…'),
  );
}

function renderView(keepScroll = false) {
  const top = scroller.scrollTop;
  const v = VIEWS.find((x) => x.id === current);
  // Rendering replaces the focused control: focus its successor, so the keyboard keeps working.
  const key = keepScroll && content.contains(document.activeElement) && document.activeElement.dataset.key;
  viewCtl = v.mod.render(content) || {};
  if (keepScroll) scroller.scrollTop = top;
  const next = key && content.querySelector(`[data-key="${key}"]`);
  if (next) next.focus({ preventScroll: true });
}

function go(id) {
  if (id === current) return;
  current = id;
  scroller.scrollTop = 0;
  renderNav();
  renderView();
}

function renderChangebar() {
  const bar = document.getElementById('changebar');
  const n = pendingCount();
  bar.classList.toggle('show', n > 0);
  if (!n) return;
  fill(bar, h('div', { class: 'changebar-info' }, h('span', { class: 'pulse' }), h('strong', null, `${n} unsaved change${n === 1 ? '' : 's'}`), h('span', { class: 'muted' }, 'Nothing is written until you review and apply.')),
    h(
      'div',
      { class: 'changebar-actions' },
      h('button', { class: 'btn btn-ghost', onclick: () => clearPending() }, 'Discard'),
      h('button', { class: 'btn btn-primary', onclick: review }, 'Review & apply', icon('chevron', 16)),
    ),
  );
}

async function review() {
  let plan;
  try {
    plan = await api.planChanges(store.pending);
  } catch (err) {
    toast(err.message, { kind: 'error', timeout: 10000 });
    return;
  }
  const applied = await reviewPlan(plan);
  if (applied) clearPending();
  // Nothing to change: the files were edited elsewhere meanwhile, so look again.
  else if (!plan.items.length) await loadState();
}

subscribe((what) => {
  if (what === 'status') {
    renderStatusPill();
    if (viewCtl.onStatus) viewCtl.onStatus();
  } else if (what === 'pending') {
    renderChangebar();
    renderNav();
    if (current === 'audio' || current === 'tweaks') renderView(true);
  } else if (what === 'state') {
    renderChangebar();
    renderNav();
    if (viewCtl.onState) viewCtl.onState();
    else renderView(true);
    showBrokenFiles();
  }
});

let brokenShown = false;
function showBrokenFiles() {
  const broken = store.state.brokenFiles.filter((b) => b.scope === 'user');
  if (!broken.length || brokenShown) return;
  brokenShown = true;
  toast(`${broken[0].path.split('/').pop()} has a syntax error PipeWire may reject: ${broken[0].error}`, {
    kind: 'error',
    timeout: 0,
    action: {
      label: 'Open',
      run: () => {
        if (current === 'files') viewCtl.openPath(broken[0].path);
        else {
          files.select(broken[0].path);
          go('files');
        }
      },
    },
  });
}

window.addEventListener('beforeunload', (e) => {
  // main.js then asks whether to close anyway.
  if (pendingCount() || files.hasUnsavedEdits()) e.returnValue = false;
});

// A newer build's notice, above the version in the sidebar.
function showUpdate(state) {
  const box = document.getElementById('update');
  box.hidden = !state.notice;
  if (!state.notice) return;
  fill(
    box,
    h('span', null, state.notice),
    h('button', { class: 'btn-link', onclick: () => api.updateOpen() }, 'Open'),
    h('button', { class: 'btn-link', onclick: () => api.updateDismiss() }, 'Dismiss'),
  );
}

async function init() {
  try {
    store.info = await api.appInfo();
    const version = document.getElementById('version');
    version.textContent = `v${store.info.version}`;
    version.addEventListener('click', () => openAbout(store.info.versionLine));
    api.onUpdate(showUpdate);
    api.update().then(showUpdate).catch(() => {});
    await loadState();
  } catch (err) {
    fill(content, h('div', { class: 'banner banner-error' }, icon('alert'), `Failed to start: ${err.message}`));
    return;
  }
  renderNav();
  renderStatusPill();
  renderView();
  loadStatus();
  startStatusPolling();
}

init();
