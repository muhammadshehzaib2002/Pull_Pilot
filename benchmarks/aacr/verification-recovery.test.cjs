'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../evaluations', name), 'utf8'));
test('published unchanged-answer recovery is tied to the original failed run and preserves every successful review', () => {
  const original = read('recall-real-pr-20261029/report.json'), recovered = read('recall-improvement-20261029/citation-recovery.json');
  assert.equal(recovered.originalRunSha256, original.runSha256);
  assert.equal(recovered.originalPlanSha256, original.planSha256);
  assert.equal(recovered.modelCalls, 0); assert.equal(recovered.originalCompleted, 7); assert.equal(recovered.correctedCompleted, 8);
  assert.equal(recovered.preservedPreviouslyComplete, 7); assert.equal(recovered.recoveredReviews, 1);
  const fixed = recovered.rows.filter(r => r.oldStatus === 'FAILED'); assert.equal(fixed.length, 1);
  assert.ok(fixed[0].caseId.startsWith('cline__cline@'));
  assert.equal(fixed[0].oldValidationCode, 'reference-not-supplied'); assert.equal(fixed[0].newConfirmed, 2);
  for (const row of recovered.rows) {
    assert.match(row.draftSha256, /^[a-f0-9]{64}$/);
    if (row.oldStatus === 'COMPLETE') assert.equal(row.newConfirmed, row.oldConfirmed);
  }
  assert.equal(original.metrics.candidate.failed, 1); // The historical failure stays recorded.
});
