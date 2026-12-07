import { h, fill, icon, toast, timeAgo, confirmDialog } from '../lib.js';
import { store } from '../store.js';
import { reviewPlan } from '../review.js';

const api = window.pipewired;

export function render(root) {
  const list = h('div', { class: 'backup-list' }, h('div', { class: 'muted pad' }, 'Loading…'));

  async function refresh() {
    let items;
    try {
      items = await api.listBackups();
    } catch (err) {
      fill(list, h('div', { class: 'banner banner-error' }, icon('alert'), err.message));
      return;
    }
    if (!items.length) {
      fill(list, h('div', { class: 'empty' }, icon('history', 40), h('h3', null, 'No snapshots yet'), h('p', { class: 'muted' }, 'Pipewired saves one automatically every time you apply changes. You can also take one right now.')),
      );
      return;
    }
    fill(list, ...items.map((b, i) =>
        h(
          'div',
          { class: 'backup' },
          h('div', { class: 'backup-icon' }, icon(b.auto ? 'history' : 'camera', 20)),
          h(
            'div',
            { class: 'backup-main' },
            h('div', { class: 'backup-title' }, b.reason, i === 0 ? h('span', { class: 'tag tag-accent' }, 'Latest') : null, !b.auto ? h('span', { class: 'tag' }, 'Manual') : null),
            h('div', { class: 'muted small' }, `${new Date(b.created).toLocaleString()} · ${timeAgo(b.created)} · ${b.files.length} file${b.files.length === 1 ? '' : 's'}`),
            b.files.length
              ? h('div', { class: 'backup-files mono small muted' }, b.files.slice(0, 4).map((f) => `${f.app}/${f.rel}`).join('  ·  ') + (b.files.length > 4 ? `  · +${b.files.length - 4} more` : ''))
              : h('div', { class: 'backup-files small muted' }, 'Your config folders were empty (pure system defaults).'),
          ),
          h(
            'div',
            { class: 'backup-actions' },
            h('button', { class: 'btn btn-secondary btn-sm', onclick: () => restore(b) }, icon('undo', 15), 'Restore…'),
            h('button', { class: 'icon-btn danger', title: 'Delete snapshot', onclick: () => del(b) }, icon('trash', 17)),
          ),
        ),
      ),
    );
  }

  async function restore(b) {
    try {
      const plan = await api.planRestore(b.id);
      const ok = await reviewPlan(plan, { title: 'Restore snapshot' });
      if (ok) refresh();
    } catch (err) {
      toast(err.message, { kind: 'error' });
    }
  }

  async function del(b) {
    const ok = await confirmDialog({ title: 'Delete snapshot?', message: `“${b.reason}” from ${new Date(b.created).toLocaleString()} will be permanently deleted.`, confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api.deleteBackup(b.id);
      refresh();
    } catch (err) {
      toast(err.message, { kind: 'error' });
    }
  }

  async function snapshot() {
    try {
      await api.createBackup('Manual snapshot');
      toast('Snapshot saved.', { kind: 'success' });
      refresh();
    } catch (err) {
      toast(err.message, { kind: 'error' });
    }
  }

  fill(root, h(
      'header',
      { class: 'page-head row' },
      h('div', null, h('h1', null, 'Backups'), h('p', { class: 'muted' }, 'Snapshots of your PipeWire and WirePlumber settings. Restoring shows you exactly what will change first.')),
      h(
        'div',
        { class: 'head-actions' },
        h('button', { class: 'btn btn-ghost', onclick: () => api.openPath(store.info.paths.dataDir + '/backups').catch((e) => toast(e.message, { kind: 'error' })) }, icon('folder', 16), 'Open folder'),
        h('button', { class: 'btn btn-primary', onclick: snapshot }, icon('camera', 16), 'Take snapshot'),
      ),
    ),
    list,
  );
  refresh();
  return { onState: refresh };
}
