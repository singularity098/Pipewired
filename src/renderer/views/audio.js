import { h, fill, icon, fmtRate, fmtMs, shortPath } from '../lib.js';
import { store, setting, shownValue, shownRates, setPendingSetting, loadStatus } from '../store.js';

const PRESETS = [
  { q: 128, label: 'Ultra low', hint: 'Pro audio, fast PC' },
  { q: 256, label: 'Low latency', hint: 'Gaming, music making' },
  { q: 512, label: 'Balanced', hint: 'Responsive & stable' },
  { q: 1024, label: 'Default', hint: 'Safe for everything' },
  { q: 2048, label: 'Max stability', hint: 'Fixes stubborn crackles' },
];

export function sourceLine(s) {
  const home = store.info && store.info.paths.home;
  const pending = Object.prototype.hasOwnProperty.call(store.pending.settings, s.id);
  const parts = [];
  if (pending) {
    parts.push(h('span', { class: 'src src-pending' }, icon('edit', 13), store.pending.settings[s.id] === null ? 'Will reset to system default' : 'Unsaved change'));
  } else if (s.source && s.source.scope === 'user') {
    parts.push(h('span', { class: 'src src-user', title: s.source.path }, icon('file', 13), 'Set in ', h('span', { class: 'mono' }, shortPath(s.source.path, home))));
  } else if (s.source) {
    parts.push(h('span', { class: 'src', title: s.source.path }, icon('lock', 13), 'System setting'));
  } else {
    parts.push(h('span', { class: 'src' }, icon('lock', 13), 'PipeWire default'));
  }
  const pv = store.pending.settings[s.id];
  if (pending && (pv === null || !s.userDefined)) {
    parts.push(h('button', { class: 'link-btn', onclick: () => setPendingSetting(s.id, s.value) }, 'Undo'));
  } else if (s.userDefined) {
    parts.push(h('button', { class: 'link-btn', onclick: () => setPendingSetting(s.id, null) }, 'Reset to default'));
  }
  return h('div', { class: 'source-line' }, parts);
}

function statusHero() {
  const st = store.status;
  const live = st && st.live;
  // It answers, or systemd says so: not every system runs it as a systemd service.
  const running = live || (st && st.services && st.services.pipewire === 'active');
  const unknown = !st || (st.services && st.services.pipewire === 'unknown');
  const pill = running
    ? h('span', { class: 'pill pill-ok' }, h('span', { class: 'dot' }), 'PipeWire is running')
    : unknown
      ? h('span', { class: 'pill pill-warn' }, h('span', { class: 'dot' }), 'PipeWire not detected')
      : h('span', { class: 'pill pill-bad' }, h('span', { class: 'dot' }), 'PipeWire is stopped');
  const v = st && st.versions;
  const forced = live && (live.forceRate || live.forceQuantum);
  const rate = live && (live.forceRate || live.rate);
  const quantum = live && (live.forceQuantum || live.quantum);
  return h(
    'section',
    { class: 'hero' },
    h(
      'div',
      { class: 'hero-left' },
      pill,
      h('h2', null, live ? 'Your audio right now' : 'Live status unavailable'),
      h(
        'p',
        { class: 'muted' },
        v && v.pipewire ? `PipeWire ${v.pipewire}` : 'PipeWire version unknown',
        v && v.wireplumber ? ` · WirePlumber ${v.wireplumber}` : '',
      ),
      forced ? h('p', { class: 'warn-line' }, icon('alert', 14), 'An app or script is forcing these values at runtime.') : null,
    ),
    h(
      'div',
      { class: 'stats' },
      stat('Sample rate', rate ? fmtRate(rate) : '—'),
      stat('Buffer', quantum ? `${quantum}` : '—', quantum ? 'samples' : ''),
      stat('Latency', quantum && rate ? fmtMs(quantum, rate) : '—'),
      h('button', { class: 'icon-btn hero-refresh', title: 'Refresh', onclick: () => loadStatus() }, icon('refresh')),
    ),
  );
}

function stat(label, value, unit) {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-value' }, value, unit ? h('span', { class: 'stat-unit' }, ` ${unit}`) : null), h('div', { class: 'stat-label' }, label));
}

function rateCard() {
  const s = setting('rate');
  const cur = shownValue('rate');
  return h(
    'section',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('div', { class: 'card-icon' }, icon('wave')), h('div', null, h('h3', null, s.label), h('p', { class: 'muted' }, s.help))),
    h(
      'div',
      { class: 'segmented' },
      s.options.map((r) =>
        h(
          'button',
          { class: `seg ${r === cur ? 'active' : ''}`, 'data-key': `rate-${r}`, onclick: () => setPendingSetting('rate', r) },
          h('span', { class: 'seg-main' }, fmtRate(r)),
          h('span', { class: 'seg-sub' }, r === 44100 ? 'CD' : r === 48000 ? 'Standard' : r === 96000 ? 'Hi-Res' : r === 192000 ? 'Studio' : ''),
        ),
      ),
    ),
    !s.options.includes(cur) ? h('p', { class: 'muted small' }, `Currently set to a custom value: ${cur}`) : null,
    rateWarning(),
    sourceLine(s),
  );
}

function rateWarning() {
  const rate = shownValue('rate');
  const allowed = shownRates();
  if (allowed.includes(rate)) return null;
  return inlineWarning(`${fmtRate(rate)} isn't in your allowed sample rates. `, 'Add it', () =>
    setPendingSetting('allowedRates', [...allowed, rate].sort((a, b) => a - b)),
  );
}

function inlineWarning(text, action, run) {
  return h('div', { class: 'inline-warn' }, icon('alert', 15), h('span', null, text), h('button', { class: 'link-btn', onclick: run }, action));
}

/** PipeWire silently keeps the buffer size between the minimum and maximum. */
function quantumWarning() {
  const q = shownValue('quantum');
  const max = shownValue('maxQuantum');
  const min = shownValue('minQuantum');
  if (q > max) return inlineWarning(`PipeWire will use ${max}, your maximum buffer size. `, `Raise it to ${q}`, () => setPendingSetting('maxQuantum', q));
  if (q < min) return inlineWarning(`PipeWire will use ${min}, your minimum buffer size. `, `Lower it to ${q}`, () => setPendingSetting('minQuantum', q));
  return null;
}

function quantumCard() {
  const s = setting('quantum');
  const cur = shownValue('quantum');
  const rate = shownValue('rate') || 48000;
  const opts = s.options;
  let idx = opts.indexOf(cur);
  if (idx < 0) idx = opts.findIndex((o) => o >= cur);
  if (idx < 0) idx = opts.length - 1;

  const readoutNum = h('span', { class: 'big-num' }, String(cur));
  const readoutMs = h('span', { class: 'big-ms' }, fmtMs(cur, rate));
  const slider = h('input', {
    type: 'range',
    min: 0,
    max: opts.length - 1,
    step: 1,
    value: idx,
    class: 'slider',
    'data-key': 'quantum',
    'aria-label': s.label,
    oninput: (e) => {
      const q = opts[Number(e.target.value)];
      readoutNum.textContent = String(q);
      readoutMs.textContent = fmtMs(q, rate);
      paint(e.target);
    },
    onchange: (e) => setPendingSetting('quantum', opts[Number(e.target.value)]),
  });
  function paint(el) {
    const pct = (Number(el.value) / (opts.length - 1)) * 100;
    el.style.setProperty('--fill', `${pct}%`);
  }
  paint(slider);

  return h(
    'section',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('div', { class: 'card-icon' }, icon('sliders')), h('div', null, h('h3', null, s.label), h('p', { class: 'muted' }, s.help))),
    h(
      'div',
      { class: 'quantum' },
      h('div', { class: 'readout' }, readoutNum, h('span', { class: 'big-unit' }, 'samples'), h('span', { class: 'readout-sep' }), readoutMs, h('span', { class: 'big-unit' }, 'latency')),
      slider,
      h('div', { class: 'ticks' }, opts.map((o) => h('span', null, String(o)))),
      h('div', { class: 'scale-labels' }, h('span', null, '← Less delay'), h('span', null, 'More stable →')),
    ),
    h(
      'div',
      { class: 'presets' },
      PRESETS.map((p) =>
        h(
          'button',
          { class: `preset ${p.q === cur ? 'active' : ''}`, 'data-key': `preset-${p.q}`, onclick: () => setPendingSetting('quantum', p.q) },
          h('span', { class: 'preset-label' }, p.label),
          h('span', { class: 'preset-hint' }, `${p.q} · ${fmtMs(p.q, rate)}`),
          h('span', { class: 'preset-desc' }, p.hint),
        ),
      ),
    ),
    quantumWarning(),
    sourceLine(s),
  );
}

function advancedCard() {
  const allowed = setting('allowedRates');
  const curAllowed = shownRates();
  const toggleRate = (r) => {
    const set = new Set(curAllowed);
    if (set.has(r)) set.delete(r);
    else set.add(r);
    if (!set.size) return;
    setPendingSetting('allowedRates', [...set].sort((a, b) => a - b));
  };
  const select = (id) => {
    const s = setting(id);
    const cur = shownValue(id);
    const options = s.options.includes(cur) ? s.options : [...s.options, cur].sort((a, b) => a - b);
    return h(
      'div',
      { class: 'field' },
      h('label', null, s.label),
      h(
        'div',
        { class: 'select-wrap' },
        h(
          'select',
          { 'data-key': id, onchange: (e) => setPendingSetting(id, Number(e.target.value)) },
          options.map((o) => h('option', { value: o, selected: o === cur }, `${o} samples`)),
        ),
      ),
      h('p', { class: 'muted small' }, s.help),
      sourceLine(s),
    );
  };
  const open = sessionStorage.getItem('advancedOpen') === '1' || Object.keys(store.pending.settings).some((k) => ['allowedRates', 'minQuantum', 'maxQuantum'].includes(k));
  return h(
    'details',
    { class: 'card advanced', open, ontoggle: (e) => sessionStorage.setItem('advancedOpen', e.target.open ? '1' : '0') },
    h('summary', null, h('div', { class: 'card-icon' }, icon('spark')), h('div', null, h('h3', null, 'Advanced'), h('p', { class: 'muted' }, 'Automatic rate switching and buffer limits')), h('span', { class: 'summary-chevron' }, icon('chevron'))),
    h(
      'div',
      { class: 'advanced-body' },
      h(
        'div',
        { class: 'field' },
        h('label', null, allowed.label),
        h('div', { class: 'chips' }, allowed.options.map((r) => h('button', { class: `chip ${curAllowed.includes(r) ? 'on' : ''}`, 'data-key': `allowed-${r}`, onclick: () => toggleRate(r) }, curAllowed.includes(r) ? icon('check', 14) : null, fmtRate(r)))),
        h('p', { class: 'muted small' }, allowed.help),
        sourceLine(allowed),
      ),
      h('div', { class: 'grid-2' }, select('minQuantum'), select('maxQuantum')),
    ),
  );
}

function devicesCard() {
  const devs = store.status && store.status.devices;
  const body = !devs
    ? h('p', { class: 'muted' }, 'Device list unavailable (is PipeWire running?).')
    : !devs.length
      ? h('p', { class: 'muted' }, 'No audio devices found.')
      : ['output', 'input'].map((kind) => {
        const list = devs.filter((d) => d.kind === kind);
        if (!list.length) return null;
        return h(
          'div',
          { class: 'dev-group' },
          h('h4', { class: 'section-label' }, kind === 'output' ? 'Outputs' : 'Inputs'),
          list.map((d) =>
            h(
              'div',
              { class: `device ${d.isDefault ? 'default' : ''}` },
              h('div', { class: 'device-icon' }, icon(d.api === 'bluez5' ? 'bluetooth' : kind === 'output' ? 'speaker' : 'mic', 18)),
              h('div', { class: 'device-main' }, h('div', { class: 'device-name' }, d.description), h('div', { class: 'muted small mono' }, d.name)),
              d.rate ? h('span', { class: 'tag' }, fmtRate(d.rate)) : null,
              d.state ? h('span', { class: `state state-${d.state}` }, d.state) : null,
              d.isDefault ? h('span', { class: 'tag tag-accent' }, 'Default') : null,
            ),
          ),
        );
      });
  return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'card-icon' }, icon('speaker')), h('div', null, h('h3', null, 'Devices'), h('p', { class: 'muted' }, 'Sound cards and headsets PipeWire can see'))), body);
}

export function render(root) {
  const heroBox = h('div', null, statusHero());
  const devBox = h('div', null, devicesCard());
  fill(root, h('header', { class: 'page-head' }, h('h1', null, 'Audio'), h('p', { class: 'muted' }, 'Pick a sample rate and buffer size, then press Review & apply.')),
    heroBox,
    h('div', { class: 'stack' }, rateCard(), quantumCard(), advancedCard(), devBox),
  );
  return {
    onStatus() {
      fill(heroBox, statusHero());
      fill(devBox, devicesCard());
    },
  };
}
