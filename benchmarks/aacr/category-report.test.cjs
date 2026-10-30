'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCategoryReport, markdown } = require('./category-report.cjs');

const comment = (category, ai) => ({ category, is_ai_comment: ai, note: 'n', path: 'a.c', context: 'Diff Level' });
const dataset = [
  { githubPrUrl: 'https://github.com/o/r/pull/1', source_commit: 's1', target_commit: 't1',
    comments: [comment('Code Defect', false), comment('Security Vulnerability', true), comment('Maintainability and Readability', true)] },
  { githubPrUrl: 'https://github.com/o/r/pull/2', source_commit: 's2', target_commit: 't2', comments: [comment('Code Defect', true)] },
  { githubPrUrl: 'https://github.com/o/r/pull/3', source_commit: 's3', target_commit: 't3', comments: [comment('Code Defect', false)] },
];
const findings = [
  { caseId: 'o__r@t1', reviewStatus: 'COMPLETE', outcome: 'MATCHES_KNOWN_ISSUE', matchedReferenceIds: ['r0'] },
  { caseId: 'o__r@t1', reviewStatus: 'COMPLETE', outcome: 'ADDITIONAL_VALID', matchedReferenceIds: [] },
  { caseId: 'o__r@t3', reviewStatus: 'FAILED', outcome: 'MATCHES_KNOWN_ISSUE', matchedReferenceIds: ['r0'] },
];

test('splits recall by issue kind and author, and leaves style out of the defects-only score', () => {
  const report = buildCategoryReport({ dataset, findings, completedCases: ['o__r@t1', 'o__r@s2'] });
  assert.deepEqual(report.scope.all, { found: 1, total: 4, recall: 0.25 });
  assert.deepEqual(report.scope.defectsOnly, { found: 1, total: 3, recall: 0.3333 });
  assert.deepEqual(report.scope.humanDefectsOnly, { found: 1, total: 1, recall: 1 });
  assert.deepEqual(report.categories['Maintainability and Readability'], { found: 0, total: 1, recall: 0 });
  assert.deepEqual(report.authors, { human: { found: 1, total: 1, recall: 1 }, ai: { found: 0, total: 3, recall: 0 } });
  assert.equal(report.silentCases, 1);
  assert.equal(report.findingsPerCase, 1);
  assert.deepEqual(report.outcomes, { MATCHES_KNOWN_ISSUE: 1, ADDITIONAL_VALID: 1 });
});

test('ignores findings from failed reviews and refuses unknown cases', () => {
  const report = buildCategoryReport({ dataset, findings, completedCases: ['o__r@t3'] });
  assert.deepEqual(report.scope.all, { found: 0, total: 1, recall: 0 });
  assert.throws(() => buildCategoryReport({ dataset, findings, completedCases: ['o__r@missing'] }), /Unknown case/);
});

test('renders the defects-only score first, with its limits stated', () => {
  const text = markdown(buildCategoryReport({ dataset, findings, completedCases: ['o__r@t1'] }));
  assert.match(text, /\| Defects only \(code defect, security, performance\) \| 1 \| 2 \| 50\.0% \|/);
  assert.match(text, /not human verification/);
});

test('stale reference IDs on rejected or undecided findings cannot earn match credit', () => {
  const imported = ['FALSE_POSITIVE', 'CANNOT_VERIFY', 'NOT_EVALUATED', 'ADDITIONAL_VALID'].map(outcome => ({
    caseId: 'o__r@t1', reviewStatus: 'COMPLETE', outcome, matchedReferenceIds: ['r0', 'r1'],
  }));
  imported.push({ caseId: 'o__r@t1', outcome: 'MATCHES_KNOWN_ISSUE', verdict: 'INCORRECT', matchedReferenceIds: ['r0'] });
  const report = buildCategoryReport({ dataset, findings: imported, completedCases: ['o__r@t1'] });
  assert.equal(report.scope.defectsOnly.found, 0);
  assert.equal(report.scope.all.found, 0);
  // Rejected reports remain visible in noise/count reporting.
  assert.equal(report.findingsPerCase, 5);
});

test('reveals skipped and unknown reference file coverage without changing raw denominators', () => {
  const report = buildCategoryReport({ dataset, findings, completedCases: ['o__r@t1', 'o__r@s2'], coverage: [
    { caseId: 'o__r@t1', files: [{ path: 'a.c', status: 'SKIPPED', reason: 'IGNORE_RULE' }] },
    { caseId: 'o__r@s2', files: [] },
  ] });
  assert.deepEqual(report.referenceCoverage, { reviewed: 0, skipped: 3, failed: 0, pending: 0, unknown: 1 });
  assert.equal(report.scope.all.total, 4);
  assert.equal(report.scope.all.found, 1);
  assert.match(markdown(report), /not audited defect recall/);
  assert.match(markdown(report), /Raw denominators above are unchanged/);
});
