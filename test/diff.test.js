'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { diffLines } = require('../src/main/diff');

test('diff marks removals before additions with context', () => {
  const d = diffLines('a\nb\nc\nd\n', 'a\nB\nc\nd\n', 1);
  assert.deepStrictEqual(d.lines.map((l) => l.t + l.text), [' a', '-b', '+B', ' c']);
  assert.strictEqual(d.added, 1);
  assert.strictEqual(d.removed, 1);
});

test('diff handles created and deleted files', () => {
  assert.strictEqual(diffLines(null, 'x\ny\n').added, 2);
  assert.strictEqual(diffLines('x\n', null).removed, 1);
});
