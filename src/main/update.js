// The update check: at most once a day, read build.json of the chosen channel's latest GitHub
// release and compare build numbers. It only tells the window about a newer build and opens its
// release page; nothing is downloaded or installed, and nothing about the user is sent.
'use strict';

const REPO = 'https://github.com/singularity098/pipewired/releases';
const DAY = 24 * 60 * 60 * 1000;

const urls = {
  release: { json: `${REPO}/latest/download/build.json`, page: `${REPO}/latest` },
  dev: { json: `${REPO}/download/dev/build.json`, page: `${REPO}/tag/dev` },
};

// Which build this is: build/package.js writes `build` and `channel` into the packaged
// package.json from CI's APP_BUILD and APP_CHANNEL. Run from the source, it's a local build.
function ownBuild(pkg) {
  const build = Number(pkg.build) || 0;
  const channel = build && (pkg.channel === 'release' || pkg.channel === 'dev') ? pkg.channel : 'local';
  return { build, channel };
}

function versionLine(version, { build, channel }) {
  if (channel === 'release') return `Version ${version} · Build ${build}`;
  if (channel === 'dev') return `Version ${version} · Build ${build} · Dev`;
  return `Version ${version} · Local build`;
}

const parts = (v) => String(v).split('.').map((n) => Number(n) || 0);
function higher(a, b) {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// A local build has no number to compare, so only a higher version counts for it.
function newer(latest, own, ownVersion) {
  return own.build ? latest.build > own.build : higher(latest.version, ownVersion);
}

// `state` is kept by main.js (update.json in the data folder): the choices, and what was last seen.
function create({ state, own, version, fetch, save, changed, now = Date.now }) {
  const enabled = () => (typeof state.check === 'boolean' ? state.check : own.build > 0);
  const channel = () =>
    state.channel === 'dev' || state.channel === 'release' ? state.channel : own.channel === 'dev' ? 'dev' : 'release';

  // Check Now: the channel it was for, and 'checking', 'failed' or 'done'.
  let asked = null;

  function latest() {
    const l = (state.latest || {})[channel()];
    return l && typeof l.version === 'string' && Number.isInteger(l.build) ? l : null;
  }

  function shown() {
    const l = latest();
    const notice =
      enabled() && l && newer(l, own, version) && l.build !== state.dismissed
        ? `Pipewired ${l.version} build ${l.build} is out`
        : '';
    return { check: enabled(), dev: channel() === 'dev', notice, ...status(l) };
  }

  // What's beside Check Now, and whether there's a later build to open (a dismissed one too).
  function status(l) {
    const mine = asked && asked.channel === channel() ? asked.state : null;
    if (mine === 'checking') return { status: 'Checking…', newer: false };
    if (mine === 'failed') return { status: 'No answer, or no build there yet', newer: false };
    if (l && newer(l, own, version)) return { status: `Build ${l.build} is out`, newer: true };
    let line = enabled() ? 'Also once a day by itself' : 'Only when you ask';
    if (mine === 'done' && l) line = own.build ? 'You have the latest build' : `The latest is build ${l.build}`;
    return { status: line, newer: false };
  }

  // Asks GitHub what a channel has; false without an answer.
  async function request(c) {
    state.at = { ...state.at, [c]: now() }; // a failed try waits a day too
    save();
    try {
      const res = await fetch(urls[c].json, { signal: AbortSignal.timeout(10000), credentials: 'omit' });
      if (!res.ok) return false;
      const j = await res.json();
      if (typeof j.version !== 'string' || !/^[\d.]{1,32}$/.test(j.version) || !Number.isInteger(j.build)) return false;
      state.latest = { ...state.latest, [c]: { version: j.version, build: j.build } };
      save();
      changed();
      return true;
    } catch (e) {
      return false; // offline, or no release yet
    }
  }

  async function check() {
    if (!enabled()) return;
    const c = channel();
    const last = (state.at || {})[c];
    if (last && now() - last >= 0 && now() - last < DAY) return;
    await request(c);
  }

  // Asks at once, however lately it was done and with the daily check off too.
  async function checkNow() {
    const c = channel();
    if (asked && asked.channel === c && asked.state === 'checking') return;
    asked = { channel: c, state: 'checking' };
    changed();
    const ok = await request(c);
    if (asked && asked.channel === c) asked = { channel: c, state: ok ? 'done' : 'failed' };
    changed();
  }

  return {
    shown,
    check,
    checkNow,
    page: () => urls[channel()].page,
    set(key, on) {
      if (key === 'check') state.check = !!on;
      else if (key === 'dev') {
        state.channel = on ? 'dev' : 'release';
        asked = null;
      } else return;
      save();
      changed();
      return check();
    },
    dismiss() {
      const l = latest();
      if (!l) return;
      state.dismissed = l.build;
      save();
      changed();
    },
  };
}

module.exports = { create, ownBuild, versionLine };
