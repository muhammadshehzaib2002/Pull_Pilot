const { test } = require('node:test');
const assert = require('node:assert/strict');
const { corpusHash, labelTemplate, sha } = require('./lib.cjs');
const { qualityComparison } = require('./quality-comparison.cjs');

test('a failed clean review cannot masquerade as a noise reduction on matched successful controls', () => {
  const corpus = { cases: [1, 2].map(n => ({ id: `control-${n}`, family: 'authored', category: 'logic', variant: 'clean', expectedBugs: [] })) };
  const finding = { filePath: 'x.js', lineNumber: 1, issue: 'unsupported hypothetical input', suggestion: 'guard it' };
  const left = { id: 'left', corpusSha256: corpusHash(corpus), mode: 'live', timingScope: 'review-core', results: corpus.cases.map(c => ({
    caseId: c.id, repetition: 1, inputSha256: sha(c.id), status: 'ok', durationMs: 1, aiDurationMs: 1,
    findings: [finding], usage: [], costUsd: null,
  })) };
  const right = structuredClone(left); right.id = 'right';
  Object.assign(right.results[0], { status: 'error', error: 'ai-invalid-response', findings: [] });
  const labels = run => { const l = labelTemplate(run, corpus); l.reviewer = 'test';
    for (const item of l.labels) Object.assign(item, { verdict: 'fp', rationale: 'unsupported by contract' }); return l; };
  const result = qualityComparison(corpus, left, right, labels(left), labels(right));
  assert.equal(result.left.metrics.falseComments, 2);
  assert.equal(result.right.metrics.falseComments, 1);
  assert.equal(result.matchedSuccessful.cases, 1);
  assert.equal(result.matchedSuccessful.left.falseComments, 1);
  assert.equal(result.matchedSuccessful.right.falseComments, 1);
  assert.equal(result.operations.right.failures.length, 1);
  assert.equal(result.operations.right.casesWithoutUsage, 2);
  right.results[0].inputSha256 = 'changed';
  assert.throws(() => qualityComparison(corpus, left, right, labels(left), labels(right)), /identical/);
});
