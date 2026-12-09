'use strict';
/*
 * Snapshots of the user's PipeWire and WirePlumber config directories.
 *
 * Layout: <dataDir>/backups/<id>/manifest.json + files/<app>/<relative path>
 * A snapshot records every file in ~/.config/pipewire and ~/.config/wireplumber, so restoring
 * it puts both directories back exactly as they were (files created later are removed).
 * Pipewired's own systemd units (app "systemd", see config.managedSystemdFiles) are included
 * the same way, so undoing a tweak that adds a service removes the service too.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const MAX_AUTO_BACKUPS = 50;
const MAX_FILE_SIZE = 4 * 1024 * 1024;

function backupsDir() {
  return path.join(config.paths().dataDir, 'backups');
}

function walk(dir, base = dir, out = []) {
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.push(path.relative(base, p));
  }
  return out;
}

/** Every snapshotted area: [app, root dir, relative files that exist now]. */
function areas() {
  const P = config.paths();
  const out = Object.entries(P.apps).map(([app, a]) => [app, a.user, walk(a.user)]);
  out.push(['systemd', P.systemdUser, config.managedSystemdFiles()]);
  return out;
}

function makeId() {
  const t = new Date().toISOString().replace(/[:.]/g, '-');
  return `${t}-${crypto.randomBytes(3).toString('hex')}`;
}

function create(reason, { auto = true } = {}) {
  const id = makeId();
  const dir = path.join(backupsDir(), id);
  const files = [];
  for (const [app, root, rels] of areas()) {
    for (const rel of rels) {
      const src = path.join(root, rel);
      let st;
      try {
        st = fs.statSync(src);
      } catch {
        continue;
      }
      if (st.size > MAX_FILE_SIZE) continue;
      const dst = path.join(dir, 'files', app, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      files.push({ app, rel, size: st.size });
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    id,
    created: new Date().toISOString(),
    reason: reason || 'Snapshot',
    auto,
    roots: Object.fromEntries(areas().map(([app, root]) => [app, root])),
    files,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  prune();
  return manifest;
}

function list() {
  let ids;
  try {
    ids = fs.readdirSync(backupsDir());
  } catch {
    return [];
  }
  const out = [];
  for (const id of ids) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(backupsDir(), id, 'manifest.json'), 'utf8'));
      out.push(m);
    } catch {
      /* ignore broken entries */
    }
  }
  return out.sort((x, y) => (x.created < y.created ? 1 : -1));
}

function get(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Invalid backup id');
  const m = JSON.parse(fs.readFileSync(path.join(backupsDir(), id, 'manifest.json'), 'utf8'));
  return m;
}

function remove(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Invalid backup id');
  fs.rmSync(path.join(backupsDir(), id), { recursive: true, force: true });
}

function prune() {
  const auto = list().filter((m) => m.auto);
  for (const m of auto.slice(MAX_AUTO_BACKUPS)) remove(m.id);
}

/** Files to write/delete to make the user config dirs match snapshot `id`. */
function restoreFiles(id) {
  const m = get(id);
  const changes = [];
  for (const [app, root, rels] of areas()) {
    const inSnap = new Map(m.files.filter((f) => f.app === app).map((f) => [f.rel, f]));
    const current = new Set(rels);
    for (const rel of inSnap.keys()) {
      const target = path.join(root, rel);
      const after = fs.readFileSync(path.join(backupsDir(), id, 'files', app, rel), 'utf8');
      const before = config.readText(target);
      if (before !== after) changes.push({ path: target, before, after });
    }
    for (const rel of current) {
      if (inSnap.has(rel)) continue;
      const target = path.join(root, rel);
      changes.push({ path: target, before: config.readText(target), after: null });
    }
  }
  return { manifest: m, changes };
}

module.exports = { create, list, get, remove, restoreFiles, backupsDir };
