'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { score } = require('./security-rerun-score.cjs');

test('credits a supported defect located through any duplicate site and keeps failed reviews unlocated', () => {
  const ref = (line) => ({ path: 'a.go', side: 'right', start_line: line, end_line: line });
  const dataset = { instances: [{ id: 'p@1', referenceComments: [ref(10), ref(50), ref(90)] }, { id: 'q@1', referenceComments: [ref(5)] }] };
  const audit = { rows: [
    { caseId: 'p@1', referenceId: 'r0', verdict: 'SUPPORTED', duplicateOf: null },
    { caseId: 'p@1', referenceId: 'r1', verdict: 'DUPLICATE', duplicateOf: 'r0' },
    { caseId: 'p@1', referenceId: 'r2', verdict: 'NON_ACTIONABLE', duplicateOf: null },
    { caseId: 'q@1', referenceId: 'r0', verdict: 'SUPPORTED', duplicateOf: null }] };
  const run = { id: 'x', results: [
    { caseId: 'p@1', status: 'COMPLETE', findings: [{ filePath: 'a.go', lineNumber: 52, confidence: 'POSSIBLE' }] },
    { caseId: 'q@1', status: 'ERROR', findings: [{ filePath: 'a.go', lineNumber: 5 }] }] };
  const s = score({ run, dataset, audit });
  assert.equal(s.located, 1);
  assert.equal(s.distinctSupportedDefects, 2);
  assert.equal(s.distinctSupportedDefectsLocated, 1);
  assert.equal(s.rows[1].locatedConfidence, 'POSSIBLE');
  assert.equal(s.rows[3].located, false);
  assert.equal(s.nonActionableOrUnverifiableLocated, 0);
});
