'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { locates, score, compare } = require('./location-score.cjs');

const ref = (extra = {}) => ({ path: 'a.ts', side: 'right', start_line: 10, end_line: 12, category: 'Code Defect', is_ai_comment: false, ...extra });
test('a finding locates a reference only on the same file within the range plus slack', () => {
  assert.equal(locates({ filePath: 'a.ts', lineNumber: 7 }, ref()), true);
  assert.equal(locates({ filePath: 'a.ts', lineNumber: 15 }, ref()), true);
  assert.equal(locates({ filePath: 'a.ts', lineNumber: 16 }, ref()), false);
  assert.equal(locates({ filePath: 'b.ts', lineNumber: 11 }, ref()), false);
  assert.equal(locates({ filePath: 'a.ts', lineNumber: 11 }, ref({ side: 'left' })), false);
  assert.equal(locates({ filePath: 'a.ts', lineNumber: 10 }, ref({ end_line: null })), true);
});
test('scores defects, human defects, security and silent reviews separately', () => {
  const instances = new Map([['x', { referenceComments: [ref(), ref({ start_line: 50, end_line: 50, category: 'Security Vulnerability', is_ai_comment: true }),
    ref({ start_line: 90, end_line: 90, category: 'Maintainability and Readability' })] }], ['y', { referenceComments: [ref()] }]]);
  const value = score([{ caseId: 'x', findings: [{ filePath: 'a.ts', lineNumber: 11 }, { filePath: 'z.ts', lineNumber: 1 }] }, { caseId: 'y', findings: [] }], instances);
  assert.deepEqual(value.all, { found: 1, total: 4 }); assert.deepEqual(value.defects, { found: 1, total: 3 });
  assert.deepEqual(value.humanDefects, { found: 1, total: 2 }); assert.deepEqual(value.security, { found: 0, total: 1 });
  assert.equal(value.silentReviews, 1); assert.equal(value.findings, 2); assert.equal(value.findingsLocatingAReference, 1);
});
test('compares only PRs both runs completed and separates confirmed-only findings', () => {
  const dataset = { instances: [{ id: 'x', referenceComments: [ref()] }, { id: 'y', referenceComments: [ref()] }] };
  const oldStatus = { coverage: [{ caseId: 'x', status: 'COMPLETE' }, { caseId: 'y', status: 'ERROR' }], candidates: [] };
  const newRun = { results: [{ caseId: 'x', status: 'COMPLETE', findings: [{ filePath: 'a.ts', lineNumber: 11, confidence: 'POSSIBLE' }] },
    { caseId: 'y', status: 'COMPLETE', findings: [{ filePath: 'a.ts', lineNumber: 11 }] }] };
  const value = compare(oldStatus, newRun, dataset);
  assert.equal(value.commonCompletedPRs, 1); assert.deepEqual(value.previous.defects, { found: 0, total: 1 });
  assert.deepEqual(value.current.defects, { found: 1, total: 1 }); assert.deepEqual(value.currentConfirmedOnly.defects, { found: 0, total: 1 });
});
