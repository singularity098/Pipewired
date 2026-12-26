'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipewired-test-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
const script = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const log = path.join(tmp, 'log');
const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n');

process.env.HOME = tmp;
process.env.XDG_CONFIG_HOME = '';
const PATH = process.env.PATH;
const { restart } = require('../src/main/system');

// A systemctl that knows only `units`.
function systemctl(units) {
  fs.writeFileSync(log, '');
  script('systemctl', `echo "$*" >> '${log}'
case "$2" in
  show) case " ${units} " in *" $5 "*) echo loaded;; *) echo not-found;; esac;;
  restart) shift 2; for u; do case " ${units} " in *" $u "*) ;; *) echo "Unit $u not found." >&2; exit 5;; esac; done;;
esac`);
  process.env.PATH = `${bin}:${PATH}`;
}

test('restarts only the services there are', async () => {
  systemctl('pipewire.service');
  assert.deepStrictEqual(await restart(), { ok: true });
  assert.deepStrictEqual(calls().filter((c) => / restart /.test(c)), ['--user restart pipewire.service']);
  systemctl('wireplumber.service');
  assert.match((await restart()).message, /isn't run by systemd/);
  process.env.PATH = path.join(tmp, 'nothing');
  assert.match((await restart()).message, /systemctl was not found/);
  process.env.PATH = PATH;
});

test('the launcher does not run itself when the app is missing', () => {
  const marker = path.join(tmp, 'ran');
  script('pipewired', `touch '${marker}'`);
  const launcher = path.join(__dirname, '..', 'build', 'pipewired.sh');
  const r = spawnSync('sh', [launcher], { env: { PATH: `${bin}:${PATH}`, PIPEWIRED_ELECTRON: 'true' }, encoding: 'utf8' });
  assert.ok(!fs.existsSync(marker), r.stderr);
  execFileSync('sh', ['-n', launcher]);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
