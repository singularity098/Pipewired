'use strict';
/* Talking to the running PipeWire: status, live values, devices, restarting services. */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');
const { TWEAK_UNITS } = require('./settings');

function run(cmd, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), missing: err && err.code === 'ENOENT' });
    });
  });
}

function parseMetadata(out) {
  // update: id:0 key:'clock.rate' value:'48000' type:''
  const vals = {};
  const re = /key:'([^']*)' value:'([^']*)'/g;
  let m;
  while ((m = re.exec(out))) vals[m[1]] = m[2];
  return vals;
}

async function versions() {
  const pw = await run('pipewire', ['--version']);
  const wp = await run('wireplumber', ['--version']);
  const pick = (r, re) => {
    const m = re.exec(r.stdout);
    return m ? m[1] : null;
  };
  return {
    pipewire: pick(pw, /libpipewire\s+([\d.]+)/) || pick(pw, /([\d]+\.[\d]+\.[\d]+)/),
    wireplumber: pick(wp, /libwireplumber\s+([\d.]+)/) || pick(wp, /([\d]+\.[\d]+\.[\d]+)/),
  };
}

async function services() {
  const units = ['pipewire', 'pipewire-pulse', 'wireplumber'];
  const out = {};
  for (const u of units) {
    const r = await run('systemctl', ['--user', 'is-active', `${u}.service`]);
    out[u] = r.missing ? 'unknown' : r.stdout.trim() || 'unknown';
  }
  return out;
}

async function liveSettings() {
  const r = await run('pw-metadata', ['-n', 'settings']);
  if (!r.ok) return null;
  const v = parseMetadata(r.stdout);
  const num = (k) => (v[k] !== undefined && v[k] !== '' ? Number(v[k]) : null);
  return {
    rate: num('clock.rate'),
    quantum: num('clock.quantum'),
    minQuantum: num('clock.min-quantum'),
    maxQuantum: num('clock.max-quantum'),
    forceRate: num('clock.force-rate'),
    forceQuantum: num('clock.force-quantum'),
  };
}

async function devices() {
  const r = await run('pw-dump', [], 8000);
  if (!r.ok) return null;
  let objs;
  try {
    objs = JSON.parse(r.stdout);
  } catch {
    return null;
  }
  let defaultSink = null;
  let defaultSource = null;
  for (const o of objs) {
    if (o.type === 'PipeWire:Interface:Metadata' && o.props && o.props['metadata.name'] === 'default') {
      for (const m of o.metadata || []) {
        const name = m.value && m.value.name;
        if (m.key === 'default.audio.sink') defaultSink = name;
        if (m.key === 'default.audio.source') defaultSource = name;
      }
    }
  }
  const list = [];
  for (const o of objs) {
    if (o.type !== 'PipeWire:Interface:Node' || !o.info || !o.info.props) continue;
    const p = o.info.props;
    const cls = p['media.class'];
    if (cls !== 'Audio/Sink' && cls !== 'Audio/Source') continue;
    const params = (o.info.params && o.info.params.Format) || [];
    const fmt = params[0] || {};
    list.push({
      id: o.id,
      name: p['node.name'],
      description: p['node.description'] || p['node.nick'] || p['node.name'],
      kind: cls === 'Audio/Sink' ? 'output' : 'input',
      api: p['device.api'] || (String(p['node.name'] || '').startsWith('bluez') ? 'bluez5' : null),
      state: o.info.state,
      rate: fmt.rate || null,
      channels: fmt.channels || null,
      isDefault: p['node.name'] === (cls === 'Audio/Sink' ? defaultSink : defaultSource),
    });
  }
  return list;
}

async function status() {
  const [v, s, live, devs] = await Promise.all([versions(), services(), liveSettings(), devices()]);
  return { versions: v, services: s, live, devices: devs };
}

async function restart() {
  // Tweaks may have added or removed Pipewired's own systemd units: let systemd see that, and
  // stop any whose unit file is gone (a running unit outlives its deleted file).
  const reload = await run('systemctl', ['--user', 'daemon-reload'], 15000);
  if (!reload.missing) {
    const gone = TWEAK_UNITS.filter((u) => !fs.existsSync(path.join(config.paths().systemdUser, u)));
    if (gone.length) await run('systemctl', ['--user', 'stop', ...gone], 15000);
  }
  if (reload.missing) return { ok: false, message: 'systemctl was not found. Please log out and back in to apply the changes.' };
  // Some setups lack pipewire-pulse or WirePlumber: restart what exists.
  const units = [];
  for (const u of ['pipewire.service', 'pipewire-pulse.service', 'wireplumber.service']) {
    const r = await run('systemctl', ['--user', 'show', '--property=LoadState', '--value', u]);
    if (!r.ok) return { ok: false, message: r.stderr.trim() || 'systemctl did not answer.' };
    if (r.stdout.trim() === 'loaded') units.push(u);
  }
  if (!units.includes('pipewire.service')) {
    return { ok: false, message: "it isn't run by systemd here. Please log out and back in to apply the changes." };
  }
  const r = await run('systemctl', ['--user', 'restart', ...units], 30000);
  if (!r.ok) return { ok: false, message: (r.stderr || 'Restart failed').trim() };
  // Give the session manager a moment to bring devices back.
  await new Promise((res) => setTimeout(res, 1200));
  return { ok: true };
}

module.exports = { status, restart, parseMetadata };
