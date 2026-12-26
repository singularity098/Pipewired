'use strict';
/*
 * Turns requested changes into an itemized plan, and applies reviewed plans.
 *
 * A plan is a list of human-readable items plus the exact file writes needed. Plans are kept
 * in the main process and referenced by token, so only what the user reviewed gets written.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const spa = require('./spa-json');
const config = require('./config');
const backups = require('./backups');
const { diffLines } = require('./diff');
const { SETTINGS, TWEAKS, MANAGED_DROPIN, MANAGED_HEADER, readValue } = require('./settings');

const plans = new Map();

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function available(def, wpMode) {
  if (def.requires === 'wireplumber-conf') return wpMode === 'conf';
  return true;
}

function managedPath(def) {
  return path.join(config.paths().apps[def.app].user, `${def.conf}.d`, MANAGED_DROPIN);
}

/** The files a tweak consists of, as absolute paths with their content. */
function tweakFiles(t) {
  const P = config.paths();
  const list = t.files || [{ app: t.app, file: t.file, content: t.content }];
  return list.map((f) => ({ path: path.join(f.app === 'systemd' ? P.systemdUser : P.apps[f.app].user, f.file), content: f.content }));
}

function describeSource(s) {
  if (!s) return null;
  return { path: s.path, scope: s.scope, kind: s.kind, managed: path.basename(s.path) === MANAGED_DROPIN || /pipewired/.test(path.basename(s.path)) };
}

/** Every definition of a setting, lowest priority first, with values as PipeWire understands them. */
function definitionsOf(def, stack) {
  return config.definitions(stack, def.path).map((d) => ({ ...d, value: readValue(def, d.value) }));
}

/** Current state of every setting and tweak. */
function getState() {
  const wpMode = config.wireplumberMode();
  const stacks = new Map();
  const stackFor = (def) => {
    const k = `${def.app}/${def.conf}`;
    if (!stacks.has(k)) stacks.set(k, config.loadStack(def.app, def.conf));
    return stacks.get(k);
  };

  const settings = SETTINGS.map((def) => {
    const ok = available(def, wpMode);
    const stack = ok ? stackFor(def) : [];
    const defs = definitionsOf(def, stack);
    const eff = defs[defs.length - 1] || null;
    const sysDefs = defs.filter((d) => d.source.scope === 'system');
    const systemDefault = sysDefs.length ? sysDefs[sysDefs.length - 1].value : def.default;
    return {
      id: def.id,
      group: def.group,
      label: def.label,
      help: def.help,
      type: def.type,
      options: def.options,
      available: ok,
      value: eff ? eff.value : def.default,
      systemDefault,
      systemDefined: sysDefs.length > 0,
      source: describeSource(eff && eff.source),
      userDefined: defs.some((d) => d.source.scope === 'user'),
      key: def.path.join(' → '),
    };
  });

  const tweaks = TWEAKS.map((t) => {
    const ok = available(t, wpMode);
    const files = tweakFiles(t);
    // Only "on" when every file is there; turning a half-installed tweak on completes it.
    const enabled = ok && files.every((f) => fs.existsSync(f.path));
    // Written by an older Pipewired (or edited since): "on", with an update to offer.
    const outdated = enabled && files.some((f) => config.readContent(f.path) !== f.content);
    return { id: t.id, label: t.label, help: t.help, available: ok, enabled, outdated, file: files[0].path, files: files.map((f) => f.path) };
  });

  const brokenFiles = [];
  for (const stack of stacks.values()) {
    for (const s of stack) if (s.error) brokenFiles.push({ path: s.path, scope: s.scope, error: s.error });
  }

  return { settings, tweaks, wireplumberMode: wpMode, brokenFiles, paths: config.paths() };
}

function needText(p, content) {
  if (Buffer.isBuffer(content)) throw new Error(`${p} isn't UTF-8 text, so Pipewired can't edit it without damaging it.`);
  return content;
}

class FileSet {
  constructor() {
    this.files = new Map();
  }
  read(p) {
    return this.files.has(p) ? this.files.get(p).after : config.readContent(p);
  }
  write(p, text) {
    if (!config.isWritablePath(p)) throw new Error(`Refusing to write outside user config: ${p}`);
    if (!this.files.has(p)) this.files.set(p, { path: p, before: config.readContent(p) });
    this.files.get(p).after = text;
  }
  overrides() {
    const o = {};
    for (const [p, f] of this.files) o[p] = f.after;
    return o;
  }
  list() {
    return [...this.files.values()].filter((f) => !config.sameContent(f.before, f.after));
  }
}

function store(items, fileList, meta = {}) {
  const token = crypto.randomBytes(12).toString('hex');
  const files = fileList.map((f) => ({
    path: f.path,
    before: f.before,
    after: f.after,
    action: f.before === null ? 'create' : f.after === null ? 'delete' : 'modify',
  }));
  plans.set(token, { items, files, meta, created: Date.now() });
  // Keep the map small.
  if (plans.size > 20) plans.delete(plans.keys().next().value);
  return {
    token,
    items,
    files: files.map((f) => ({ path: f.path, action: f.action, diff: diffLines(f.before, f.after) })),
    needsRestart: files.length > 0,
  };
}

/**
 * changes = { settings: { id: value | null }, tweaks: { id: boolean } }
 * A null setting value means "reset to the system default".
 */
function planChanges(changes) {
  const wpMode = config.wireplumberMode();
  const fsSet = new FileSet();
  const items = [];

  for (const [id, value] of Object.entries(changes.settings || {})) {
    const def = SETTINGS.find((s) => s.id === id);
    if (!def) throw new Error(`Unknown setting ${id}`);
    if (!available(def, wpMode)) continue;
    const stack = config.loadStack(def.app, def.conf, fsSet.overrides());
    const defs = definitionsOf(def, stack);
    const eff = defs[defs.length - 1] || null;
    const current = eff ? eff.value : def.default;
    const item = { kind: 'setting', id, label: def.label, key: def.path.join(' → '), from: current, files: [] };

    if (value === null) {
      const userDefs = defs.filter((d) => d.source.scope === 'user');
      if (!userDefs.length) continue;
      for (const p of new Set(userDefs.map((d) => d.source.path))) {
        const managed = path.basename(p) === MANAGED_DROPIN;
        fsSet.write(p, spa.removeValue(needText(p, fsSet.read(p)), def.path, managed ? 'remove' : 'comment'));
        item.files.push({ path: p, mode: managed ? 'managed' : 'in-place' });
      }
      const after = definitionsOf(def, config.loadStack(def.app, def.conf, fsSet.overrides())).pop();
      item.to = after ? after.value : def.default;
      item.reset = true;
      items.push(item);
      continue;
    }

    if (same(value, current)) continue;

    const target = eff && eff.source.scope === 'user' && eff.source.root ? eff.source.path : managedPath(def);
    let text = needText(target, fsSet.read(target));
    if (text === null) text = MANAGED_HEADER;
    try {
      fsSet.write(target, spa.setValue(text, def.path, value));
    } catch (err) {
      throw new Error(`Could not update ${target}: ${err.message}`);
    }
    item.to = value;
    item.files.push({ path: target, mode: path.basename(target) === MANAGED_DROPIN ? 'managed' : 'in-place' });

    const check = definitionsOf(def, config.loadStack(def.app, def.conf, fsSet.overrides())).pop();
    if (!check || !same(check.value, value)) {
      item.warning = `Another config file (${check ? check.source.path : 'unknown'}) overrides this setting, so it may not take effect.`;
    }
    items.push(item);
  }

  for (const [id, enabled] of Object.entries(changes.tweaks || {})) {
    const t = TWEAKS.find((x) => x.id === id);
    if (!t) throw new Error(`Unknown tweak ${id}`);
    if (!available(t, wpMode)) continue;
    const files = tweakFiles(t);
    const present = files.filter((f) => fsSet.read(f.path) !== null);
    const isOn = present.length === files.length;
    const update = enabled && isOn && files.some((f) => fsSet.read(f.path) !== f.content);
    if (enabled === isOn && !update) continue;
    const item = { kind: 'tweak', id, label: t.label, from: isOn, to: enabled, update, files: [] };
    if (enabled) {
      for (const f of files) {
        const before = fsSet.read(f.path);
        if (before === f.content) continue;
        fsSet.write(f.path, f.content);
        item.files.push({ path: f.path, mode: before === null ? 'create' : 'in-place' });
      }
      if (t.note) item.note = t.note;
    } else {
      for (const f of present) {
        fsSet.write(f.path, null);
        item.files.push({ path: f.path, mode: 'delete' });
      }
    }
    items.push(item);
  }

  return store(items, fsSet.list(), { reason: 'Before changing settings' });
}

/** Plan for replacing a user config file's text (the file editor). */
function planFileEdit(p, newText) {
  const abs = path.resolve(p);
  if (!config.isUserConfigPath(abs)) throw new Error('Only files in your own config folders can be edited.');
  if (abs.endsWith('.conf')) {
    const err = spa.validate(newText);
    if (err) throw new Error(`The file has a syntax error on line ${err.line}: ${err.message}`);
  }
  const fsSet = new FileSet();
  needText(abs, fsSet.read(abs));
  fsSet.write(abs, newText);
  const items = fsSet.list().length
    ? [{ kind: 'file', label: `Edit ${path.basename(abs)}`, files: [{ path: abs, mode: 'in-place' }] }]
    : [];
  return store(items, fsSet.list(), { reason: `Before editing ${path.basename(abs)}` });
}

function planFileDelete(p) {
  const abs = path.resolve(p);
  if (!config.isUserConfigPath(abs)) throw new Error('Only files in your own config folders can be removed.');
  const fsSet = new FileSet();
  fsSet.write(abs, null);
  const items = [{ kind: 'file', label: `Remove ${path.basename(abs)}`, files: [{ path: abs, mode: 'delete' }] }];
  return store(items, fsSet.list(), { reason: `Before removing ${path.basename(abs)}` });
}

function planRestore(id) {
  const { manifest, changes } = backups.restoreFiles(id);
  const items = changes.map((c) => ({
    kind: 'restore',
    label: c.after === null ? `Remove ${path.basename(c.path)}` : c.before === null ? `Bring back ${path.basename(c.path)}` : `Restore ${path.basename(c.path)}`,
    files: [{ path: c.path, mode: c.after === null ? 'delete' : c.before === null ? 'create' : 'in-place' }],
  }));
  return store(items, changes, { reason: `Before restoring snapshot from ${manifest.created}` });
}

function writeAtomic(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.pipewired-tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, content);
    try {
      const st = fs.statSync(p);
      fs.chmodSync(tmp, st.mode);
    } catch {
      /* new file */
    }
    fs.renameSync(tmp, p);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function put(p, content) {
  if (content === null) fs.rmSync(p, { force: true });
  else writeAtomic(p, content);
}

/** Apply a reviewed plan. Takes a snapshot first; returns { backup }. */
function applyPlan(token) {
  const plan = plans.get(token);
  if (!plan) throw new Error('This change list has expired. Please review the changes again.');
  for (const f of plan.files) {
    if (!config.isWritablePath(f.path)) throw new Error(`Refusing to write outside user config: ${f.path}`);
    if (!config.sameContent(config.readContent(f.path), f.before)) {
      throw new Error(`${f.path} was changed by something else since you reviewed it. Please review again.`);
    }
  }
  const backup = plan.files.length ? backups.create(plan.meta.reason) : null;
  const done = [];
  try {
    for (const f of plan.files) {
      put(f.path, f.after);
      done.push(f);
    }
  } catch (err) {
    // All or nothing: put back what was already written.
    for (const f of done.reverse()) {
      try {
        put(f.path, f.before);
      } catch {
        /* it's in the backup */
      }
    }
    throw new Error(`Nothing was changed: ${err.message}`);
  }
  plans.delete(token);
  return { backup, changed: plan.files.map((f) => f.path) };
}

module.exports = { getState, planChanges, planFileEdit, planFileDelete, planRestore, applyPlan };
