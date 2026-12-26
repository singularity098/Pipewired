import { h, fill, icon } from '../lib.js';
import { store, shownTweak, shownValue, setPendingTweak, updateTweak, setPendingSetting } from '../store.js';
import { sourceLine } from './audio.js';

function toggle(key, on, onchange, disabled) {
  return h(
    'button',
    { class: `toggle ${on ? 'on' : ''}`, role: 'switch', 'aria-checked': on ? 'true' : 'false', 'data-key': key, disabled, onclick: () => onchange(!on) },
    h('span', { class: 'knob' }),
  );
}

function tweakRow(t) {
  const on = shownTweak(t.id);
  const pending = Object.prototype.hasOwnProperty.call(store.pending.tweaks, t.id);
  return h(
    'div',
    { class: `option ${t.available ? '' : 'disabled'}` },
    h(
      'div',
      { class: 'option-main' },
      h('div', { class: 'option-title' }, t.label, pending ? h('span', { class: 'tag tag-pending' }, 'unsaved') : null),
      h('p', { class: 'muted' }, t.help),
      t.outdated && !pending
        ? h('div', { class: 'note-line' }, icon('info', 14), 'Its files differ from what this version of Pipewired installs.', h('button', { class: 'link-btn', onclick: () => updateTweak(t.id) }, 'Update'))
        : null,
    ),
    toggle(t.id, on, (v) => setPendingTweak(t.id, v), !t.available),
  );
}

function settingRow(s) {
  const on = !!shownValue(s.id);
  return h(
    'div',
    { class: `option ${s.available ? '' : 'disabled'}` },
    h('div', { class: 'option-main' }, h('div', { class: 'option-title' }, s.label), h('p', { class: 'muted' }, s.help), s.available ? sourceLine(s) : null),
    toggle(s.id, on, (v) => setPendingSetting(s.id, v), !s.available),
  );
}

export function render(root) {
  const st = store.state;
  const wp = st.wireplumberMode;
  const banner =
    wp === 'lua'
      ? h('div', { class: 'banner banner-warn' }, icon('alert'), h('div', null, h('strong', null, 'Older WirePlumber detected (0.4). '), 'These options need WirePlumber 0.5 or newer, which uses the new config format. Your distribution may offer an update.'))
      : wp === 'missing'
        ? h('div', { class: 'banner banner-warn' }, icon('alert'), h('div', null, h('strong', null, 'WirePlumber was not found. '), 'These options are applied by WirePlumber, PipeWire’s session manager.'))
        : null;
  const bt = st.settings.filter((s) => s.group === 'bluetooth');
  fill(root, h('header', { class: 'page-head' }, h('h1', null, 'Tweaks & fixes'), h('p', { class: 'muted' }, 'One-click fixes for the most common PipeWire annoyances.')),
    banner,
    h(
      'section',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('div', { class: 'card-icon' }, icon('spark')), h('div', null, h('h3', null, 'Common fixes'), h('p', { class: 'muted' }, 'Each fix is a small file (or, for HDMI, a file and a small background service) that Pipewired adds, and removes again when you turn it off.'))),
      h('div', { class: 'options' }, st.tweaks.map(tweakRow)),
    ),
    h(
      'section',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('div', { class: 'card-icon' }, icon('bluetooth')), h('div', null, h('h3', null, 'Bluetooth'), h('p', { class: 'muted' }, 'Headphones, earbuds and headsets'))),
      h('div', { class: 'options' }, bt.map(settingRow)),
    ),
  );
  return {};
}
