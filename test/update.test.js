'use strict';
const test = require('node:test');
const assert = require('assert');
const { create, ownBuild, versionLine } = require('../src/main/update.js');

const answer = (json) => async () => ({ ok: true, json: async () => json });

test('the version line says build and channel', () => {
  assert.strictEqual(versionLine('0.1.0', ownBuild({ build: 8, channel: 'dev' })), 'Version 0.1.0 · Build 8 · Dev');
  assert.strictEqual(versionLine('1.0.0', ownBuild({ build: 9, channel: 'release' })), 'Version 1.0.0 · Build 9');
  assert.strictEqual(versionLine('0.1.0', ownBuild({})), 'Version 0.1.0 · Local build');
});

test('a local build only checks when asked to', async () => {
  let asked = 0;
  const local = create({
    state: {}, own: ownBuild({}), version: '1.0.0',
    fetch: async () => { asked++; return answer({ version: '1.0.0', build: 99 })(); },
    save() {}, changed() {},
  });
  await local.check();
  assert.strictEqual(asked, 0);
  await local.set('check', true);
  assert.strictEqual(asked, 1);
  assert.strictEqual(local.shown().notice, '');
});

test('once a day, only later builds, dismissable', async () => {
  let time = 1e12;
  let build = 31;
  const urls = [];
  const dev = create({
    state: {}, own: ownBuild({ build: 30, channel: 'dev' }), version: '1.0.0',
    fetch: async (url) => { urls.push(url); return answer({ version: '1.0.0', build })(); },
    save() {}, changed() {}, now: () => time,
  });
  await dev.check();
  await dev.check();
  assert.strictEqual(urls.length, 1);
  assert.match(urls[0], /download\/dev\/build\.json$/);
  assert.strictEqual(dev.shown().notice, 'Pipewired 1.0.0 build 31 is out');
  dev.dismiss();
  assert.strictEqual(dev.shown().notice, '');
  build = 29;
  time += 25 * 60 * 60 * 1000;
  await dev.check();
  assert.strictEqual(dev.shown().notice, '');
  await dev.set('dev', false);
  assert.match(urls[urls.length - 1], /latest\/download\/build\.json$/);
});

test('switching the channel while Check Now waits is fine', async () => {
  const answers = [];
  const u = create({
    state: {}, own: ownBuild({ build: 3, channel: 'dev' }), version: '1.0.0',
    fetch: () => new Promise((r) => answers.push(() => r({ ok: true, json: async () => ({ version: '1.0.0', build: 4 }) }))),
    save() {}, changed() {},
  });
  const asked = u.checkNow();
  const switched = u.set('dev', false);
  answers.forEach((go) => go());
  await Promise.all([asked, switched]);
  assert.strictEqual(u.shown().status, 'Build 4 is out');
});
