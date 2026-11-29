'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toSarif } = require('./to-sarif.cjs');

const review = { result: {
  findings: [{ filePath: 'testcode\\benchmark_test_00357.py', lineNumber: 24, agentType: 'security', priority: 'high', issue: 'XSS' }],
  possible: [{ filePath: 'testcode/benchmark_test_00358.py', lineNumber: 9, issue: 'maybe', uncertainty: 'unclear' }],
} };

test('confirmed findings become SARIF results with posix paths and lines', () => {
  const sarif = toSarif([review]);
  assert.equal(sarif.version, '2.1.0');
  const [r] = sarif.runs[0].results;
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(r.locations[0].physicalLocation.artifactLocation.uri, 'testcode/benchmark_test_00357.py');
  assert.equal(r.locations[0].physicalLocation.region.startLine, 24);
  assert.equal(r.ruleId, 'security');
});

test('possible findings are excluded unless requested', () => {
  assert.equal(toSarif([review], { includePossible: true }).runs[0].results.length, 2);
});

test('empty or odd input does not crash and bad lines fall back to line 1', () => {
  assert.equal(toSarif([{}, { result: { findings: [] } }]).runs[0].results.length, 0);
  const odd = { result: { findings: [{ filePath: 'a.py', lineNumber: 'x', issue: 'i' }, { lineNumber: 3 }] } };
  const results = toSarif([odd]).runs[0].results;
  assert.equal(results.length, 1);
  assert.equal(results[0].locations[0].physicalLocation.region.startLine, 1);
});
