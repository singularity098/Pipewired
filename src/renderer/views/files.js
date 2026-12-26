import { h, fill, icon, toast, shortPath, confirmDialog } from '../lib.js';
import { store } from '../store.js';
import { reviewPlan } from '../review.js';

const api = window.pipewired;

// Remember the open file across view switches.
let selected = null;
let draft = null; // { path, text, original }

export function select(path) {
  selected = path;
}
export function hasUnsavedEdits() {
  return !!draft && draft.text !== draft.original;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Lightweight SPA-JSON syntax highlighting. */
function highlight(text) {
  const re = /(#[^\n]*)|("(?:\\.|[^"\\\n])*"?)|([{}[\]])|([=:])|([^\s{}[\]=:,"#]+)/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    out += escapeHtml(text.slice(last, m.index));
    last = re.lastIndex;
    const t = m[0];
    let cls;
    if (m[1]) cls = 'tk-comment';
    else if (m[2]) cls = /^\s*[=:]/.test(text.slice(last)) ? 'tk-key' : 'tk-string';
    else if (m[3]) cls = 'tk-brace';
    else if (m[4]) cls = 'tk-op';
    else if (/^(true|false|null)$/.test(t)) cls = 'tk-bool';
    else if (/^-?\d+(\.\d+)?(\/\d+)?$/.test(t)) cls = 'tk-num';
    else if (/^\s*[=:{]/.test(text.slice(last))) cls = 'tk-key';
    else cls = 'tk-word';
    out += `<span class="${cls}">${escapeHtml(t)}</span>`;
  }
  out += escapeHtml(text.slice(last));
  return out + '\n';
}

function makeEditor({ text, readOnly, onInput }) {
  const gutter = h('div', { class: 'gutter' });
  const pre = h('pre', { class: 'hl', 'aria-hidden': 'true' });
  const ta = h('textarea', { class: 'code-input', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', wrap: 'off', readonly: readOnly });
  ta.value = text;
  let errorLine = null;

  function paint() {
    pre.innerHTML = highlight(ta.value);
    const n = ta.value.split('\n').length;
    const frag = [];
    for (let i = 1; i <= n; i++) frag.push(`<div class="${i === errorLine ? 'err' : ''}">${i}</div>`);
    gutter.innerHTML = frag.join('');
    sync();
  }
  function sync() {
    pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    gutter.style.transform = `translateY(${-ta.scrollTop}px)`;
  }
  ta.addEventListener('scroll', sync);
  ta.addEventListener('input', () => {
    paint();
    onInput(ta.value);
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !readOnly) {
      e.preventDefault();
      document.execCommand('insertText', false, '    '); // unlike setRangeText, Ctrl+Z can undo it
    }
  });
  paint();
  const el = h('div', { class: 'editor' }, h('div', { class: 'gutter-wrap' }, gutter), h('div', { class: 'code' }, pre, ta));
  return {
    el,
    setText(t) {
      ta.value = t;
      paint();
    },
    setErrorLine(l) {
      errorLine = l;
      paint();
    },
    focusLine(l) {
      const lines = ta.value.split('\n');
      let pos = 0;
      for (let i = 0; i < l - 1 && i < lines.length; i++) pos += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(pos, pos + (lines[l - 1] || '').length);
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
      ta.scrollTop = Math.max(0, (l - 5) * lh);
    },
  };
}

export function render(root) {
  const home = store.info.paths.home;
  const listBox = h('nav', { class: 'file-list' }, h('div', { class: 'muted pad' }, 'Loading…'));
  const pane = h('div', { class: 'file-pane' });
  let files = [];

  async function refreshList() {
    try {
      files = await api.listFiles();
    } catch (err) {
      fill(listBox, h('div', { class: 'banner banner-error' }, err.message));
      return;
    }
    const groups = [
      ['pipewire', 'user', 'PipeWire · your files'],
      ['wireplumber', 'user', 'WirePlumber · your files'],
      ['pipewire', 'system', 'PipeWire · system'],
      ['wireplumber', 'system', 'WirePlumber · system'],
    ];
    const userEmpty = !files.some((f) => f.scope === 'user');
    fill(listBox, userEmpty ? h('div', { class: 'hint-box' }, icon('info', 16), h('span', null, 'You have no personal config files yet. Changes you make on the Audio or Tweaks pages create them.')) : null,
      ...groups.map(([app, scope, title]) => {
        const fs = files.filter((f) => f.app === app && f.scope === scope);
        if (!fs.length) return null;
        return h(
          'div',
          { class: 'file-group' },
          h('div', { class: 'section-label' }, scope === 'system' ? icon('lock', 12) : null, title),
          fs.map((f) =>
            h(
              'button',
              { class: `file-item ${selected === f.path ? 'active' : ''}`, title: f.path, onclick: () => open(f) },
              icon('file', 15),
              h('span', { class: 'file-name' }, h('span', null, f.name), h('span', { class: 'file-dir' }, shortPath(f.path, home).replace(/\/[^/]+$/, ''))),
              /pipewired/.test(f.name) ? h('span', { class: 'tag tag-accent tiny' }, 'Pipewired') : null,
              draft && draft.path === f.path && draft.text !== draft.original ? h('span', { class: 'dirty-dot', title: 'Unsaved changes' }) : null,
            ),
          ),
        );
      }),
    );
  }

  async function open(f) {
    if (hasUnsavedEdits() && draft.path !== f.path) {
      const ok = await confirmDialog({ title: 'Discard unsaved edits?', message: `Your edits to ${draft.path.split('/').pop()} haven't been saved.`, confirmLabel: 'Discard', danger: true });
      if (!ok) return;
    }
    let text;
    try {
      text = await api.readFile(f.path);
    } catch (err) {
      toast(err.message, { kind: 'error' });
      return;
    }
    selected = f.path;
    if (hasUnsavedEdits() && draft.path === f.path && draft.original !== text) {
      const discard = await confirmDialog({ title: 'File changed on disk', message: `${f.name} was changed since you started editing it. Discard your edits and load the new version, or keep them? You'll see the differences before anything is saved.`, cancelLabel: 'Keep my edits', confirmLabel: 'Discard edits', danger: true });
      if (discard) draft = null;
      else draft.original = text;
    }
    if (!hasUnsavedEdits() || draft.path !== f.path) draft = { path: f.path, text, original: text };
    showEditor(f);
    refreshList();
  }

  function showEditor(f) {
    const writable = f.scope === 'user';
    const isConf = f.name.endsWith('.conf');
    const statusEl = h('div', { class: 'editor-status' });
    const saveBtn = h('button', { class: 'btn btn-primary btn-sm', onclick: save, disabled: true }, icon('check', 15), 'Review & save');
    const revertBtn = h('button', { class: 'btn btn-ghost btn-sm', onclick: revert, disabled: true }, icon('undo', 15), 'Revert');

    // The text box turns Windows line ends into plain ones: put them back.
    const crlf = draft.original.includes('\r\n');
    const editor = makeEditor({
      text: draft.text,
      readOnly: !writable,
      onInput: (t) => {
        draft.text = crlf ? t.replace(/\n/g, '\r\n') : t;
        update();
      },
    });

    let vTimer = null;
    function update() {
      const dirty = draft.text !== draft.original;
      saveBtn.disabled = !dirty;
      revertBtn.disabled = !dirty;
      clearTimeout(vTimer);
      vTimer = setTimeout(validate, 200);
      listBox.querySelectorAll('.dirty-dot').forEach((d) => d.remove());
      if (dirty) {
        const act = listBox.querySelector('.file-item.active');
        if (act && !act.querySelector('.dirty-dot')) act.appendChild(h('span', { class: 'dirty-dot' }));
      }
    }
    async function validate() {
      if (!isConf) {
        fill(statusEl, h('span', { class: 'muted' }, 'Lua script (WirePlumber 0.4) — not validated'));
        return;
      }
      const err = await api.validate(draft.text);
      editor.setErrorLine(err ? err.line : null);
      fill(statusEl, err
          ? h('button', { class: 'status-err', onclick: () => editor.focusLine(err.line) }, icon('alert', 14), `Line ${err.line}: ${err.message}`)
          : h('span', { class: 'status-ok' }, icon('check', 14), 'Syntax looks good'),
      );
      if (err) saveBtn.disabled = true;
    }
    async function save() {
      try {
        const plan = await api.planFileEdit(f.path, draft.text);
        const ok = await reviewPlan(plan, { title: `Save ${f.name}` });
        if (ok) {
          draft = null;
          open(f);
        }
      } catch (err) {
        toast(err.message, { kind: 'error', timeout: 10000 });
      }
    }
    function revert() {
      draft.text = draft.original;
      editor.setText(draft.text);
      update();
    }
    async function remove() {
      try {
        const plan = await api.planFileDelete(f.path);
        const ok = await reviewPlan(plan, { title: `Remove ${f.name}` });
        if (ok) {
          selected = null;
          draft = null;
          fill(pane, placeholder());
          refreshList();
        }
      } catch (err) {
        toast(err.message, { kind: 'error' });
      }
    }

    fill(pane, h(
        'div',
        { class: 'file-head' },
        h('div', { class: 'file-title' }, h('h3', null, f.name), h('div', { class: 'mono small muted' }, shortPath(f.path, home))),
        h(
          'div',
          { class: 'file-actions' },
          writable ? h('button', { class: 'icon-btn danger', title: 'Remove this file', onclick: remove }, icon('trash', 17)) : null,
          h('button', { class: 'icon-btn', title: 'Open containing folder', onclick: () => api.openPath(f.path.replace(/\/[^/]+$/, '')).catch((e) => toast(e.message, { kind: 'error' })) }, icon('folder', 17)),
          writable ? revertBtn : null,
          writable ? saveBtn : null,
        ),
      ),
      writable
        ? null
        : h('div', { class: 'banner banner-info slim' }, icon('lock', 16), h('div', null, h('strong', null, 'System file, read only. '), 'Your own settings go in ', h('span', { class: 'mono' }, '~/.config'), ' and override this file. Use the Audio and Tweaks pages to change them safely.')),
      editor.el,
      statusEl,
    );
    update();
  }

  function placeholder() {
    return h('div', { class: 'empty' }, icon('file', 40), h('h3', null, 'Pick a file to view'), h('p', { class: 'muted' }, 'Files in your own folders can be edited. You’ll see every change before it’s saved, and a backup is taken first.'));
  }

  fill(root, h('header', { class: 'page-head' }, h('h1', null, 'Config files'), h('p', { class: 'muted' }, 'For the curious: the raw files behind every setting.')),
    h('div', { class: 'files-layout' }, listBox, pane),
  );
  fill(pane, placeholder());
  refreshList().then(() => {
    const f = selected && files.find((x) => x.path === selected);
    if (f) open(f);
  });
  function openPath(path) {
    const f = files.find((x) => x.path === path);
    if (f) return open(f);
  }

  /** Files were written or removed (applied, restored, undone): show them as they are now. */
  async function onState() {
    await refreshList();
    const f = files.find((x) => x.path === selected);
    if (f && draft) {
      const text = await api.readFile(f.path).catch(() => null);
      if (draft && text !== draft.original) open(f);
    } else if (!f && !hasUnsavedEdits()) {
      selected = null;
      draft = null;
      fill(pane, placeholder());
    }
  }
  return { onState, openPath };
}
