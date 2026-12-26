'use strict';
/*
 * Snapshots of the user's PipeWire and WirePlumber config directories.
 *
 * Layout: <dataDir>/backups/<id>/manifest.json + files/<app>/<relative path>
 * A snapshot records every file in ~/.config/pipewire and ~/.config/wireplumber, so restoring
 * it puts both directories back exactly as they were (files created later are removed).
 * Pipewired's own systemd units (app "systemd", see config.managedSystemdFiles) are included
 * the same way, so undoing a tweak that adds a service removes the service too.
 *
 * Files over MAX_FILE_SIZE (impulse responses and the like) are left out: the manifest lists them
 * as `skipped`, and a restore never touches them. Linked files are saved by content; `links` says
 * the snapshot has them, as snapshots by older versions ignored links.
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

/** Files below `dir` as { rel, linked }; linked: it, or a folder it's in, is a symbolic link. */
function walk(dir, base = dir, linked = false, out = []) {
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    const viaLink = linked || e.isSymbolicLink();
    if (config.isConfigDir(e, p)) {
      // Follow one link at most, so links can't lead in circles.
      if (!(linked && e.isSymbolicLink())) walk(p, base, viaLink, out);
    } else if (e.isFile() || (e.isSymbolicLink() && fileSize(p) !== null)) {
      out.push({ rel: path.relative(base, p), linked: viaLink });
    }
  }
  return out;
}

/** Size of the regular file at `p` (or that it links to), else null. */
function fileSize(p) {
  try {
    const st = fs.statSync(p);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

/** Every snapshotted area: [app, root dir, files that exist now (as from walk)]. */
function areas() {
  const P = config.paths();
  const out = Object.entries(P.apps).map(([app, a]) => [app, a.user, walk(a.user)]);
  out.push(['systemd', P.systemdUser, config.managedSystemdFiles().map((rel) => ({ rel, linked: false }))]);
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
  const skipped = [];
  const now = areas();
  for (const [app, root, found] of now) {
    for (const { rel } of found) {
      const src = path.join(root, rel);
      const size = fileSize(src);
      if (size === null) continue;
      if (size > MAX_FILE_SIZE) {
        skipped.push({ app, rel });
        continue;
      }
      const dst = path.join(dir, 'files', app, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      files.push({ app, rel, size });
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    id,
    created: new Date().toISOString(),
    reason: reason || 'Snapshot',
    auto,
    roots: Object.fromEntries(now.map(([app, root]) => [app, root])),
    links: true,
    files,
    skipped,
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
  for (const [app, root, found] of areas()) {
    const rels = (list) => new Set((list || []).filter((f) => f.app === app).map((f) => f.rel));
    const inSnap = rels(m.files);
    const skipped = rels(m.skipped);
    for (const rel of inSnap) {
      const target = path.join(root, rel);
      const after = config.readContent(path.join(backupsDir(), id, 'files', app, rel));
      if (after === null) throw new Error(`This snapshot is damaged: its copy of ${rel} is missing.`);
      const before = config.readContent(target);
      if (!config.sameContent(before, after)) changes.push({ path: target, before, after });
    }
    for (const { rel, linked } of found) {
      if (inSnap.has(rel)) continue;
      const target = path.join(root, rel);
      // Not in the snapshot because snapshots leave it out, rather than because it's newer: keep it.
      if (skipped.has(rel) || fileSize(target) > MAX_FILE_SIZE || (linked && !m.links)) continue;
      changes.push({ path: target, before: config.readContent(target), after: null });
    }
  }
  return { manifest: m, changes };
}

module.exports = { create, list, get, remove, restoreFiles, backupsDir };
