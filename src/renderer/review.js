// The "review changes" dialog: itemized list, file diffs, apply + restart, undo.

import { h, fill, icon, modal, toast, fmtValue, shortPath } from './lib.js';
import { store, loadState, loadStatus, setting } from './store.js';

const api = window.pipewired;

function home() {
  return store.info && store.info.paths.home;
}

function modeLabel(mode) {
  return {
    managed: 'Pipewired settings file',
    'in-place': 'edited in place',
    create: 'new file',
    delete: 'file removed',
  }[mode] || mode;
}

function itemRow(item) {
  const s = item.kind === 'setting' ? setting(item.id) : null;
  let change = null;
  if (item.kind === 'setting') {
    change = h(
      'div',
      { class: 'change-values' },
      h('span', { class: 'val val-old' }, fmtValue(s, item.from)),
      icon('chevron', 14),
      h('span', { class: 'val val-new' }, fmtValue(s, item.to)),
      item.reset ? h('span', { class: 'tag' }, 'system default') : null,
    );
  } else if (item.kind === 'tweak') {
    change = h(
      'div',
      { class: 'change-values' },
      item.update ? null : [h('span', { class: 'val val-old' }, item.from ? 'On' : 'Off'), icon('chevron', 14)],
      h('span', { class: 'val val-new' }, item.to ? 'On' : 'Off'),
      item.update ? h('span', { class: 'tag' }, 'files updated') : null,
    );
  }
  const kindIcon = { setting: 'sliders', tweak: 'spark', file: 'file', restore: 'undo' }[item.kind] || 'info';
  return h(
    'li',
    { class: 'change-item' },
    h('div', { class: 'change-icon' }, icon(kindIcon, 16)),
    h(
      'div',
      { class: 'change-main' },
      h('div', { class: 'change-title' }, item.label),
      change,
      h(
        'div',
        { class: 'change-files' },
        item.files.map((f) => h('div', { class: 'mono small muted' }, shortPath(f.path, home()), h('span', { class: 'file-mode' }, ` · ${modeLabel(f.mode)}`))),
      ),
      item.warning ? h('div', { class: 'warn-line' }, icon('alert', 14), item.warning) : null,
      item.note ? h('div', { class: 'note-line' }, icon('info', 14), item.note) : null,
    ),
  );
}

export function diffView(file) {
  const lines = file.diff.lines.map((l) =>
    h(
      'div',
      { class: `dl dl-${l.t === '+' ? 'add' : l.t === '-' ? 'del' : l.t === '@' ? 'hunk' : 'ctx'}` },
      h('span', { class: 'dl-no' }, l.t === '@' ? '' : l.t === '+' ? '' : l.a || ''),
      h('span', { class: 'dl-no' }, l.t === '@' ? '' : l.t === '-' ? '' : l.b || ''),
      h('span', { class: 'dl-sign' }, l.t === '@' ? '' : l.t),
      h('span', { class: 'dl-text' }, l.text || ' '),
    ),
  );
  return h(
    'details',
    { class: 'diff', open: false },
    h(
      'summary',
      null,
      icon('chevron', 14),
      h('span', { class: 'mono' }, shortPath(file.path, home())),
      h('span', { class: `badge badge-${file.action}` }, file.action === 'create' ? 'new' : file.action === 'delete' ? 'removed' : 'modified'),
      h('span', { class: 'diff-stat' }, h('span', { class: 'add' }, `+${file.diff.added}`), ' ', h('span', { class: 'del' }, `−${file.diff.removed}`)),
    ),
    h('div', { class: 'diff-body' }, lines.length ? lines : h('div', { class: 'muted small pad' }, 'No text changes')),
  );
}

let reviewing = false;

/**
 * Show a plan for review. Resolves true when applied. One at a time: a second one, from a double
 * click, resolves false at once.
 * opts: { title, onApplied }
 */
export async function reviewPlan(plan, opts = {}) {
  if (reviewing) return false;
  reviewing = true;
  try {
    return await showReview(plan, opts);
  } finally {
    reviewing = false;
  }
}

function showReview(plan, opts) {
  return new Promise((resolve) => {
    if (!plan.items.length && !plan.files.length) {
      toast('Nothing to change — everything already matches.', { kind: 'info' });
      resolve(false);
      return;
    }
    let restartBox;
    const body = h(
      'div',
      { class: 'review' },
      h('ul', { class: 'change-list' }, plan.items.map(itemRow)),
      h('h3', { class: 'section-label' }, 'File changes'),
      h('div', { class: 'diff-list' }, plan.files.map(diffView)),
      h(
        'div',
        { class: 'review-options' },
        h(
          'label',
          { class: 'check' },
          (restartBox = h('input', { type: 'checkbox', checked: true })),
          h('span', null, h('strong', null, 'Restart PipeWire now'), h('span', { class: 'muted' }, ' — sound stops for a second; changes take effect immediately.')),
        ),
        h('div', { class: 'note' }, icon('history', 16), h('span', null, 'A backup snapshot is saved automatically first. You can roll back any time from ', h('strong', null, 'Backups'), '.')),
      ),
    );
    let applied = false;
    const applyBtn = h('button', { class: 'btn btn-primary', onclick: apply }, icon('check', 16), 'Apply changes');
    const cancelBtn = h('button', { class: 'btn btn-ghost', onclick: () => m.close() }, 'Cancel');
    const n = plan.items.length;
    const m = modal({
      title: opts.title || 'Review changes',
      subtitle: `${n} change${n === 1 ? '' : 's'} · ${plan.files.length} file${plan.files.length === 1 ? '' : 's'}`,
      body,
      wide: true,
      footer: [cancelBtn, applyBtn],
      onClose: () => resolve(applied),
    });

    async function apply() {
      m.setBusy(true);
      applyBtn.disabled = true;
      cancelBtn.disabled = true;
      fill(applyBtn, h('span', { class: 'spinner' }), 'Applying…');
      let result;
      try {
        result = await api.applyPlan(plan.token);
      } catch (err) {
        m.setBusy(false);
        applyBtn.disabled = false;
        cancelBtn.disabled = false;
        fill(applyBtn, icon('check', 16), 'Apply changes');
        toast(err.message, { kind: 'error', timeout: 10000 });
        return;
      }
      applied = true;
      let restartMsg = '';
      if (restartBox.checked) {
        fill(applyBtn, h('span', { class: 'spinner' }), 'Restarting PipeWire…');
        try {
          const r = await api.restart();
          restartMsg = r.ok ? ' PipeWire restarted.' : ` Couldn't restart PipeWire: ${r.message}`;
        } catch (err) {
          restartMsg = ` Couldn't restart PipeWire: ${err.message}`;
        }
      } else {
        restartMsg = ' They take effect the next time PipeWire restarts.';
      }
      m.setBusy(false);
      m.close();
      await loadState();
      loadStatus();
      if (opts.onApplied) opts.onApplied(result);
      const backup = result.backup;
      toast(`Changes applied.${restartMsg}`, {
        kind: restartMsg.includes("Couldn't") ? 'error' : 'success',
        timeout: 12000,
        action: backup ? { label: 'Undo', run: () => undo(backup.id) } : null,
      });
    }
  });
}

export async function undo(backupId) {
  if (reviewing) {
    toast('Finish or cancel the open review first. You can also undo from Backups.');
    return;
  }
  try {
    const plan = await api.planRestore(backupId);
    await reviewPlan(plan, { title: 'Undo changes' });
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
}
