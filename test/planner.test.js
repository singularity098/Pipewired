'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipewired-test-'));
process.env.HOME = path.join(tmp, 'home');
process.env.XDG_CONFIG_HOME = '';
process.env.XDG_DATA_HOME = '';
process.env.PIPEWIRED_SYSTEM_ROOT = path.join(tmp, 'root');

const sys = path.join(tmp, 'root', 'usr', 'share');
fs.mkdirSync(path.join(sys, 'pipewire'), { recursive: true });
fs.mkdirSync(path.join(sys, 'wireplumber'), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'fixtures', 'pipewire.conf'), path.join(sys, 'pipewire', 'pipewire.conf'));
fs.writeFileSync(path.join(sys, 'wireplumber', 'wireplumber.conf'), 'wireplumber.settings = {\n}\n');
const userPw = path.join(tmp, 'home', '.config', 'pipewire');
const userWp = path.join(tmp, 'home', '.config', 'wireplumber');
fs.mkdirSync(path.join(userPw, 'pipewire.conf.d'), { recursive: true });
const mine = path.join(userPw, 'pipewire.conf.d', '10-mine.conf');
fs.writeFileSync(mine, '# hand written\ncontext.properties = {\n    default.clock.rate = 44100 # DAC\n}\n');

const planner = require('../src/main/planner');
const backups = require('../src/main/backups');
const config = require('../src/main/config');
const spa = require('../src/main/spa-json');

const get = (id) => planner.getState().settings.find((s) => s.id === id);

test('reads effective values and their source', () => {
  assert.strictEqual(get('rate').value, 44100);
  assert.strictEqual(get('rate').source.path, mine);
  assert.strictEqual(get('rate').systemDefault, 48000);
  assert.strictEqual(get('quantum').value, 1024);
  assert.strictEqual(get('quantum').source, null);
  assert.strictEqual(planner.getState().wireplumberMode, 'conf');
});

test('plans in-place edits and managed drop-ins, applies with a backup', () => {
  const plan = planner.planChanges({ settings: { rate: 96000, quantum: 256 }, tweaks: { noSuspend: true } });
  assert.strictEqual(plan.items.length, 3);
  const rate = plan.items.find((i) => i.id === 'rate');
  assert.deepStrictEqual([rate.from, rate.to, rate.files[0].mode], [44100, 96000, 'in-place']);
  const q = plan.items.find((i) => i.id === 'quantum');
  assert.strictEqual(q.files[0].mode, 'managed');
  assert.strictEqual(plan.files.length, 3);

  const res = planner.applyPlan(plan.token);
  assert.ok(res.backup);
  assert.strictEqual(fs.readFileSync(mine, 'utf8'), '# hand written\ncontext.properties = {\n    default.clock.rate = 96000 # DAC\n}\n');
  assert.strictEqual(get('rate').value, 96000);
  assert.strictEqual(get('quantum').value, 256);
  assert.ok(fs.existsSync(path.join(userWp, 'wireplumber.conf.d', '90-pipewired-no-suspend.conf')));
  assert.strictEqual(planner.getState().tweaks.find((t) => t.id === 'noSuspend').enabled, true);
  assert.throws(() => planner.applyPlan(plan.token), /expired/);
});

test('no-op changes produce an empty plan', () => {
  const plan = planner.planChanges({ settings: { rate: 96000 }, tweaks: { noSuspend: true } });
  assert.strictEqual(plan.items.length, 0);
  assert.strictEqual(plan.files.length, 0);
});

test('reset comments out user definitions and removes managed ones', () => {
  const plan = planner.planChanges({ settings: { rate: null, quantum: null } });
  assert.strictEqual(plan.items.find((i) => i.id === 'rate').to, 48000);
  planner.applyPlan(plan.token);
  assert.match(fs.readFileSync(mine, 'utf8'), /#default\.clock\.rate = 96000 # DAC/);
  assert.doesNotMatch(fs.readFileSync(path.join(userPw, 'pipewire.conf.d', '99-pipewired.conf'), 'utf8'), /quantum/);
  assert.strictEqual(get('rate').value, 48000);
});

test('refuses to apply when a file changed after review', () => {
  const plan = planner.planChanges({ settings: { quantum: 512 } });
  fs.appendFileSync(path.join(userPw, 'pipewire.conf.d', '99-pipewired.conf'), '# sneaky\n');
  assert.throws(() => planner.applyPlan(plan.token), /changed by something else/);
});

test('warns when a later file overrides the setting', () => {
  fs.mkdirSync(path.join(tmp, 'root', 'etc', 'pipewire', 'pipewire.conf.d'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'root', 'etc', 'pipewire', 'pipewire.conf.d', 'zz-vendor.conf'), 'context.properties = { default.clock.min-quantum = 64 }\n');
  const plan = planner.planChanges({ settings: { minQuantum: 128 } });
  assert.match(plan.items[0].warning, /zz-vendor\.conf/);
});

test('file editor validates syntax and only writes user files', () => {
  assert.throws(() => planner.planFileEdit(mine, 'context.properties = {\n'), /syntax error on line 1/);
  assert.throws(() => planner.planFileEdit(path.join(sys, 'pipewire', 'pipewire.conf'), ''), /your own config/);
  const plan = planner.planFileEdit(mine, '# replaced\n');
  assert.strictEqual(plan.files[0].diff.added, 1);
  planner.applyPlan(plan.token);
  assert.strictEqual(fs.readFileSync(mine, 'utf8'), '# replaced\n');
});

test('restoring a snapshot puts the config dirs back exactly', () => {
  const first = backups.list().at(-1); // oldest: taken before the very first apply
  const plan = planner.planRestore(first.id);
  assert.ok(plan.items.some((i) => /Remove 90-pipewired-no-suspend\.conf/.test(i.label)));
  planner.applyPlan(plan.token);
  assert.strictEqual(fs.readFileSync(mine, 'utf8'), '# hand written\ncontext.properties = {\n    default.clock.rate = 44100 # DAC\n}\n');
  assert.ok(!fs.existsSync(path.join(userWp, 'wireplumber.conf.d', '90-pipewired-no-suspend.conf')));
  assert.ok(!fs.existsSync(path.join(userPw, 'pipewire.conf.d', '99-pipewired.conf')));
  // the restore itself was backed up, so it can be undone
  assert.match(backups.list()[0].reason, /Before restoring/);
});

test('never writes outside the user config dirs', () => {
  assert.strictEqual(config.isUserConfigPath(path.join(userPw, 'x.conf')), true);
  assert.strictEqual(config.isUserConfigPath(path.join(userPw, '..', 'evil.conf')), false);
  assert.throws(() => planner.planFileEdit(path.join(userPw, '..', 'evil.conf'), 'a = 1'), /your own config/);
});

test('HDMI keep-alive writes its drop-in plus systemd units, and backups cover them', () => {
  const unitDir = path.join(tmp, 'home', '.config', 'systemd', 'user');
  const unit = path.join(unitDir, 'pipewired-hdmi-keepalive.service');
  const wants = path.join(unitDir, 'pipewire.service.d', 'pipewired-hdmi-keepalive.conf');
  const dropin = path.join(userWp, 'wireplumber.conf.d', '90-pipewired-hdmi-keepalive.conf');
  const tweak = () => planner.getState().tweaks.find((t) => t.id === 'hdmiKeepAlive');
  assert.strictEqual(tweak().enabled, false);

  const plan = planner.planChanges({ tweaks: { hdmiKeepAlive: true } });
  assert.strictEqual(plan.items.length, 1);
  assert.match(plan.items[0].note, /systemd/);
  assert.deepStrictEqual(plan.files.map((f) => f.path).sort(), [dropin, unit, wants].sort());
  planner.applyPlan(plan.token);
  assert.strictEqual(tweak().enabled, true);
  assert.strictEqual(spa.validate(fs.readFileSync(dropin, 'utf8')), null);
  assert.match(fs.readFileSync(unit, 'utf8'), /ExecStart=.*pw-cat --playback --raw/);
  assert.match(fs.readFileSync(wants, 'utf8'), /Wants=pipewired-hdmi-keepalive\.service/);
  const snap = backups.list()[0]; // taken just before enabling: no units yet

  // A half-installed tweak shows as off; turning it on only adds what's missing.
  fs.rmSync(wants);
  assert.strictEqual(tweak().enabled, false);
  const fix = planner.planChanges({ tweaks: { hdmiKeepAlive: true } });
  assert.deepStrictEqual(fix.files.map((f) => f.path), [wants]);
  planner.applyPlan(fix.token);

  // The latest snapshot (before the fix) includes the units that existed then.
  assert.ok(backups.list()[0].files.some((f) => f.app === 'systemd' && f.rel === 'pipewired-hdmi-keepalive.service'));

  // Restoring the snapshot from before enabling removes the units again.
  const undo = planner.planRestore(snap.id);
  planner.applyPlan(undo.token);
  assert.ok(!fs.existsSync(unit) && !fs.existsSync(wants) && !fs.existsSync(dropin));
  assert.strictEqual(tweak().enabled, false);

  // Turning it off removes everything.
  planner.applyPlan(planner.planChanges({ tweaks: { hdmiKeepAlive: true } }).token);
  const off = planner.planChanges({ tweaks: { hdmiKeepAlive: false } });
  assert.ok(off.files.every((f) => f.action === 'delete'));
  planner.applyPlan(off.token);
  assert.ok(!fs.existsSync(unit) && !fs.existsSync(wants) && !fs.existsSync(dropin));
});

test('only pipewired-* files in the systemd user dir are writable', () => {
  const unitDir = path.join(tmp, 'home', '.config', 'systemd', 'user');
  assert.strictEqual(config.isWritablePath(path.join(unitDir, 'pipewired-x.service')), true);
  assert.strictEqual(config.isWritablePath(path.join(unitDir, 'pipewire.service.d', 'pipewired-x.conf')), true);
  assert.strictEqual(config.isWritablePath(path.join(unitDir, 'pipewire.service')), false);
  assert.strictEqual(config.isWritablePath(path.join(unitDir, 'other.service.d', 'pipewired-x.conf')), false);
  assert.strictEqual(config.isWritablePath(path.join(unitDir, '..', 'pipewired-x.service')), false);
  // the file editor still only edits PipeWire/WirePlumber config
  assert.throws(() => planner.planFileEdit(path.join(unitDir, 'pipewired-x.service'), ''), /your own config/);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
