'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const spa = require('../src/main/spa-json');

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'pipewire.conf'), 'utf8');

test('parses a stock pipewire.conf', () => {
  const o = spa.parseToJS(fixture);
  assert.strictEqual(o['context.properties']['link.max-buffers'], 16);
  assert.strictEqual(o['context.properties']['core.daemon'], true);
  assert.strictEqual(o['context.modules'].length, 3);
  assert.deepStrictEqual(o['context.modules'][0].flags, ['ifexists', 'nofail']);
  assert.strictEqual(o['context.modules'][0].args['nice.level'], -11);
  assert.deepStrictEqual(o['context.exec'], []);
});

test('parses relaxed syntax: quoted keys, colons, commas, inline objects', () => {
  const o = spa.parseToJS('a: 1, "b c" = "x\\"y"\nd { e = [ 1, 2 3 ] f = { g = "hw:0" } }\nh # note\n = 3 i == 4');
  assert.deepStrictEqual(o, { a: 1, 'b c': 'x"y', d: { e: [1, 2, 3], f: { g: 'hw:0' } }, h: 3, i: 4 });
});

test('reports syntax errors with line numbers', () => {
  const err = spa.validate('a = {\n  b = 1\n');
  assert.ok(err);
  assert.match(err.message, /Missing closing/);
  assert.strictEqual(err.line, 1);
  assert.strictEqual(spa.validate(fixture), null);
  assert.ok(spa.validate('a = [ 1 2 }'));
});

test('rejects what PipeWire rejects, instead of calling it fine', () => {
  const bad = (src, re) => assert.match((spa.validate(src) || { message: 'accepted' }).message, re, src);
  bad('a = hw:0', /':' needs quotes/);
  bad('a = [ hw:0 ]', /':' needs quotes/);
  bad('a = Köln', /'ö' is only allowed inside quotes/);
  bad('a = b\\.c', /only allowed inside quotes/);
  bad('a = "~alsa_output\\..*"', /Invalid escape/);
  bad('a = "x\ny"', /Unterminated string/);
  bad('a = "x\ty"', /Tabs/);
  bad('a = [ b = c ]', /inside list/);
  bad('a{ b = 1 }', /Missing space/);
  assert.strictEqual(spa.validate('a = "~alsa_output\\\\..*" b = "Köln"'), null);
});

test('a comment may follow a value directly', () => {
  const src = 'p = {\n    r = 44100# my DAC\n}\n';
  assert.strictEqual(spa.getValue(src, ['p', 'r']), 44100);
  assert.strictEqual(spa.setValue(src, ['p', 'r'], 48000), 'p = {\n    r = 48000 # my DAC\n}\n');
});

test('removeValue handles Windows line ends', () => {
  const src = 'p = {\r\n    a = 1 # x\r\n    b = [\r\n 2 ]\r\n}\r\n';
  assert.strictEqual(spa.removeValue(src, ['p', 'a'], 'comment'), src.replace('a =', '#a ='));
  assert.strictEqual(spa.removeValue(src, ['p', 'b'], 'comment'), src.replace('b =', '#b =').replace(' 2 ]', ' #2 ]'));
  assert.strictEqual(spa.removeValue(src, ['p', 'a'], 'remove'), src.replace('    a = 1 # x\r\n', ''));
});

test('setValue changes only the value text', () => {
  const src = 'context.properties = {\n    default.clock.rate = 44100   # my DAC\n}\n';
  const out = spa.setValue(src, ['context.properties', 'default.clock.rate'], 48000);
  assert.strictEqual(out, 'context.properties = {\n    default.clock.rate = 48000   # my DAC\n}\n');
});

test('setValue uncomments a commented-out default, keeping alignment', () => {
  const out = spa.setValue(fixture, ['context.properties', 'default.clock.quantum'], 256);
  assert.match(out, /\n    default\.clock\.quantum        = 256\n/);
  assert.doesNotMatch(out, /#default\.clock\.quantum\s/);
  // nothing else changed
  const diffLines = out.split('\n').filter((l, i) => l !== fixture.split('\n')[i]);
  assert.strictEqual(diffLines.length, 1);
  assert.strictEqual(spa.getValue(out, ['context.properties', 'default.clock.quantum']), 256);
});

test('setValue does not uncomment lines inside child objects', () => {
  const out = spa.setValue(fixture, ['context.properties', 'rt.prio'], 20);
  assert.match(out, /#rt\.time\.soft/); // untouched module args
  assert.strictEqual(spa.parseToJS(out)['context.properties']['rt.prio'], 20);
  assert.strictEqual(spa.parseToJS(out)['context.modules'][0].args['rt.prio'], 88);
});

test('setValue inserts missing keys and sections', () => {
  let out = spa.setValue('# empty\n', ['context.properties', 'default.clock.rate'], 96000);
  assert.strictEqual(out, '# empty\n\ncontext.properties = {\n    default.clock.rate = 96000\n}\n');
  out = spa.setValue(out, ['context.properties', 'default.clock.allowed-rates'], [44100, 48000]);
  assert.strictEqual(out, '# empty\n\ncontext.properties = {\n    default.clock.rate = 96000\n    default.clock.allowed-rates = [ 44100 48000 ]\n}\n');
  out = spa.setValue('a = { b = 1 }\n', ['a', 'c'], true);
  assert.strictEqual(out, 'a = { b = 1 c = true }\n');
  out = spa.setValue('a = {\n}\n', ['a', 'c'], 'x y');
  assert.strictEqual(out, 'a = {\n    c = "x y"\n}\n');
});

test('setValue refuses to treat a scalar as a section', () => {
  assert.throws(() => spa.setValue('a = 1\n', ['a', 'b'], 2), /not a section/);
});

test('removeValue comments out or removes definitions', () => {
  const src = 'p = {\n    a = 1   # keep me\n    b = 2\n}\n';
  assert.strictEqual(spa.removeValue(src, ['p', 'a'], 'comment'), 'p = {\n    #a = 1   # keep me\n    b = 2\n}\n');
  assert.strictEqual(spa.removeValue(src, ['p', 'a'], 'remove'), 'p = {\n    b = 2\n}\n');
  assert.strictEqual(spa.removeValue(src, ['p', 'zzz'], 'remove'), src);
});

test('serialize quotes ambiguous strings', () => {
  assert.strictEqual(spa.serialize('true'), '"true"');
  assert.strictEqual(spa.serialize('48000'), '"48000"');
  assert.strictEqual(spa.serialize('alsa_output.*'), 'alsa_output.*');
  assert.strictEqual(spa.serialize({ a: [1, 2] }), '{\n    a = [ 1 2 ]\n}');
});
