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
  const o = spa.parseToJS('a: 1, "b c" = "x\\"y"\nd { e = [ 1, 2 3 ] f = { g = hw:0 } }\n');
  assert.deepStrictEqual(o, { a: 1, 'b c': 'x"y', d: { e: [1, 2, 3], f: { g: 'hw:0' } } });
});

test('reports syntax errors with line numbers', () => {
  const err = spa.validate('a = {\n  b = 1\n');
  assert.ok(err);
  assert.match(err.message, /Missing closing/);
  assert.strictEqual(err.line, 1);
  assert.strictEqual(spa.validate(fixture), null);
  assert.ok(spa.validate('a = [ 1 2 }'));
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
