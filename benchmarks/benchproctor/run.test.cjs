'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, newFileDiff } = require('./run.cjs');
const { score } = require('./score.cjs');

const cases = Array.from({ length: 40 }, (_, i) => ({ name: `BenchmarkTest${String(i + 1).padStart(5, '0')}`, category: i % 2 ? 'xss' : 'cmdi', vulnerable: i < 20, cwe: 79 }));

test('sample is balanced and repeatable', () => {
  const a = sample(cases, 10, 's'), b = sample(cases, 10, 's');
  assert.deepEqual(a.map(c => c.name), b.map(c => c.name));
  assert.equal(a.filter(c => c.vulnerable).length, 5);
  assert.equal(a.length, 10);
});

test('new-file diff counts lines correctly', () => {
  const d = newFileDiff('testcode/a.py', 'x\ny\n');
  assert.match(d, /@@ -0,0 \+1,2 @@/);
  assert.match(d, /\n\+x\n\+y\n$/);
});

test('scoring separates hits, misses, false alarms and errors', () => {
  const recs = [
    { name: cases[0].name, status: 'ok', findings: [{}] },   // vulnerable, flagged: tp
    { name: cases[1].name, status: 'ok', findings: [] },     // vulnerable, missed: fn
    { name: cases[20].name, status: 'ok', findings: [{}] },  // safe, flagged: fp
    { name: cases[21].name, status: 'ok', findings: [] },    // safe, quiet: tn
    { name: cases[22].name, status: 'error', findings: [] },
  ];
  const s = score(cases, recs);
  assert.deepEqual(s.total, { tp: 1, fn: 1, fp: 1, tn: 1, errors: 1 });
  assert.equal(s.recall, 0.5);
  assert.equal(s.falseAlarmRate, 0.5);
});
