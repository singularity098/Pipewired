'use strict';
/*
 * Locating PipeWire / WirePlumber config files and resolving effective values.
 *
 * PipeWire loads `<name>.conf` from the first of these that exists:
 *   $XDG_CONFIG_HOME/pipewire, /etc/pipewire, /usr/share/pipewire
 * and then every `<name>.conf.d/*.conf` drop-in from all three directories, sorted by file
 * name (a drop-in in a higher-priority directory replaces one with the same name).
 * Later definitions override earlier ones. WirePlumber 0.5+ works the same way.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const spa = require('./spa-json');

function env(name) {
  return process.env[name] && process.env[name].length ? process.env[name] : null;
}

function paths() {
  const home = env('HOME') || os.homedir();
  const configHome = env('XDG_CONFIG_HOME') || path.join(home, '.config');
  const dataHome = env('XDG_DATA_HOME') || path.join(home, '.local', 'share');
  // PIPEWIRED_SYSTEM_ROOT lets tests (and sandboxes like Flatpak) point at another root.
  const sysRoot = env('PIPEWIRED_SYSTEM_ROOT') || '/';
  const sys = (p) => path.join(sysRoot, p);
  return {
    home,
    dataDir: path.join(dataHome, 'pipewired'),
    // Only Pipewired's own units go here (files named pipewired-*), for tweaks that need a
    // background service. See isManagedSystemdPath.
    systemdUser: path.join(configHome, 'systemd', 'user'),
    apps: {
      pipewire: {
        user: path.join(configHome, 'pipewire'),
        // low → high priority
        system: [sys('usr/share/pipewire'), sys('etc/pipewire')],
      },
      wireplumber: {
        user: path.join(configHome, 'wireplumber'),
        system: [sys('usr/share/wireplumber'), sys('etc/wireplumber')],
      },
    },
  };
}

function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function listConf(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => (d.isFile() || d.isSymbolicLink()) && d.name.endsWith('.conf'))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/**
 * Ordered list of sources (lowest priority first) for `<app>/<confName>`.
 * `overrides` maps absolute paths to replacement text (null = deleted) so plans can be
 * evaluated before anything is written.
 */
function loadStack(app, confName, overrides = {}) {
  const P = paths().apps[app];
  const dirs = [P.user, ...P.system.slice().reverse()]; // high → low
  const read = (p) => (Object.prototype.hasOwnProperty.call(overrides, p) ? overrides[p] : readText(p));
  const scopeOf = (dir) => (dir === P.user ? 'user' : 'system');

  const sources = [];
  for (const dir of dirs) {
    const p = path.join(dir, confName);
    const text = read(p);
    if (text !== null && text !== undefined) {
      sources.push({ path: p, scope: scopeOf(dir), kind: 'main', text });
      break;
    }
  }

  const dropins = new Map();
  for (const dir of dirs.slice().reverse()) { // low → high so higher priority replaces
    const d = path.join(dir, `${confName}.d`);
    const names = new Set(listConf(d));
    for (const p of Object.keys(overrides)) {
      if (path.dirname(p) === d && p.endsWith('.conf')) names.add(path.basename(p));
    }
    for (const name of names) {
      const p = path.join(d, name);
      const text = read(p);
      if (text === null || text === undefined) continue;
      dropins.set(name, { path: p, scope: scopeOf(dir), kind: 'dropin', text });
    }
  }
  const sortedNames = [...dropins.keys()].sort();
  for (const n of sortedNames) sources.push(dropins.get(n));

  for (const s of sources) {
    try {
      s.root = spa.parse(s.text);
      s.error = null;
    } catch (err) {
      s.root = null;
      s.error = err.message;
    }
  }
  return sources;
}

/** All definitions of `keyPath` in the stack, lowest priority first. */
function definitions(stack, keyPath) {
  const out = [];
  for (const s of stack) {
    if (!s.root) continue;
    const e = spa.findEntry(s.root, keyPath);
    if (e) out.push({ source: s, value: spa.toJS(e.value) });
  }
  return out;
}

function effective(stack, keyPath) {
  const d = definitions(stack, keyPath);
  return d.length ? d[d.length - 1] : null;
}

/** Every config file Pipewired knows about, for the file browser. */
function listAllFiles() {
  const P = paths();
  const out = [];
  const walk = (dir, app, scope, depth = 0) => {
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3) walk(p, app, scope, depth + 1);
      } else if (e.isFile() || e.isSymbolicLink()) {
        if (!/\.(conf|lua)$/.test(e.name)) continue;
        let size = 0;
        try {
          size = fs.statSync(p).size;
        } catch {
          continue;
        }
        out.push({ path: p, app, scope, name: e.name, size, writable: scope === 'user' });
      }
    }
  };
  for (const [app, a] of Object.entries(P.apps)) {
    walk(a.user, app, 'user');
    for (const s of a.system.slice().reverse()) walk(s, app, 'system');
  }
  return out;
}

/** True if `p` is inside one of the user config dirs (the only places we write to). */
function isUserConfigPath(p) {
  const P = paths();
  const abs = path.resolve(p);
  return Object.values(P.apps).some((a) => abs.startsWith(a.user + path.sep));
}

/*
 * The one exception to "only write inside the PipeWire/WirePlumber config dirs": tweaks may
 * add systemd user units, but only files named pipewired-* directly in ~/.config/systemd/user
 * or in its pipewire.service.d drop-in folder.
 */
const SYSTEMD_SUBDIRS = ['', 'pipewire.service.d'];

function isManagedSystemdPath(p) {
  const abs = path.resolve(p);
  const base = path.basename(abs);
  if (!/^pipewired-[\w.-]+$/.test(base)) return false;
  const root = paths().systemdUser;
  return SYSTEMD_SUBDIRS.some((sub) => path.dirname(abs) === path.join(root, sub));
}

/** Pipewired's systemd files that exist now, relative to systemdUser. */
function managedSystemdFiles() {
  const root = paths().systemdUser;
  const out = [];
  for (const sub of SYSTEMD_SUBDIRS) {
    let ents;
    try {
      ents = fs.readdirSync(path.join(root, sub), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const rel = path.join(sub, e.name);
      if (e.isFile() && isManagedSystemdPath(path.join(root, rel))) out.push(rel);
    }
  }
  return out;
}

/** Anything a reviewed plan may write: the user config dirs plus Pipewired's systemd units. */
function isWritablePath(p) {
  return isUserConfigPath(p) || isManagedSystemdPath(p);
}

function isKnownConfigPath(p) {
  const P = paths();
  const abs = path.resolve(p);
  return Object.values(P.apps).some(
    (a) => abs.startsWith(a.user + path.sep) || a.system.some((s) => abs.startsWith(s + path.sep)),
  );
}

/** 'conf' for WirePlumber ≥ 0.5 (SPA-JSON), 'lua' for 0.4, 'missing' if not found. */
function wireplumberMode() {
  const P = paths().apps.wireplumber;
  const dirs = [P.user, ...P.system];
  if (dirs.some((d) => fs.existsSync(path.join(d, 'wireplumber.conf')))) return 'conf';
  if (dirs.some((d) => fs.existsSync(path.join(d, 'main.lua')) || fs.existsSync(path.join(d, 'main.lua.d')))) return 'lua';
  return 'missing';
}

module.exports = {
  paths,
  loadStack,
  definitions,
  effective,
  listAllFiles,
  isUserConfigPath,
  isManagedSystemdPath,
  managedSystemdFiles,
  isWritablePath,
  isKnownConfigPath,
  wireplumberMode,
  readText,
};
