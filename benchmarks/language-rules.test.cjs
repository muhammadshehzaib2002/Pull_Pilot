'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { args } = require('./run.cjs');
const { panel } = require('./build-language-rules-panel.cjs');
const { corpusHash, score } = require('./lib.cjs');
const stored = require('./corpora/language-rules-confirmation-20261023.json');
test('the language confirmation corpus remains exactly reproducible', () => {
  assert.equal(corpusHash(stored), corpusHash(panel()));
  assert.equal(stored.cases.length, 6);
  for (const item of stored.cases) {
    assert.equal(item.expectedBugs.length, item.variant === 'bug' ? 1 : 0);
    for (const file of item.files) assert.ok(item.diff.includes(`diff --git a/${file.path} b/${file.path}`));
  }
  assert.equal(stored.cases.filter(item => item.files.length > 1).length, 2);
});
test('benchmarking packs is an explicit invocation option', () => {
  assert.equal(args(['--mode', 'live', '--strategy', 'grouped', '--rule-packs', 'on'])['rule-packs'], 'on');
  assert.equal(args([])['rule-packs'], undefined);
});
test('published pilot preserves the failed control, unsupported claim and unattempted candidate', () => {
  const run = require('./evaluations/language-rules-20261023/baseline-run.json');
  const labels = require('./evaluations/language-rules-20261023/baseline-labels.json');
  const report = require('./evaluations/language-rules-20261023/baseline-report.json');
  const freeze = require('./evaluations/language-rules-20261023-freeze.json');
  const candidate = require('./evaluations/language-rules-20261023/candidate-status.json');
  assert.deepEqual(score(run, stored, labels), report);
  assert.equal(run.implementationSha256, freeze.implementationSha256);
  assert.equal(run.corpusSha256, freeze.corpusSha256);
  assert.equal(run.plannedCases.length, 6);
  assert.equal(run.results.length, 2);
  assert.equal(run.results[1].error, 'ai-rate-limited');
  assert.match(run.results[0].findings[0].issue, /panic/);
  assert.equal(labels.labels[0].verdict, 'fp');
  assert.match(labels.labels[0].rationale, /ErrInvalid/);
  assert.equal(candidate.status, 'unattempted');
  assert.deepEqual(candidate.plannedCases, run.plannedCases);
  assert.ok(run.results.every(result => result.reviewRules.every(receipt => receipt.mode === 'off')));
});
