const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { score, markdown, sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const { qualityComparison } = require('./quality-comparison.cjs');
const plan = require('./evaluations/quality-followup-v2-20261019-plan.json');
const root = path.join(__dirname, 'results/quality-followup-v2-20261019');
const read = (name, file) => JSON.parse(fs.readFileSync(path.join(root, name, file + '.json'), 'utf8'));
for (const [name, phase, attempted, planned] of [['fresh', 'fresh', 4, 4], ['async-development', 'async', 2, 2],
  ['candidate-domain', 'domain', 41, 97], ['baseline-domain', 'domain', 97, 97], ['baseline-paired', 'domain', 41, 41]]) {
  test(`${name} preserves the renewed cohort and explicit audit without crediting unattempted cases`, () => {
    const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, '..', plan.phases[phase].corpus), 'utf8'));
    const run = read(name, 'run'), labels = read(name, 'labels'), report = read(name, 'report');
    assert.deepEqual(score(run, corpus, labels), report);
    assert.equal(fs.readFileSync(path.join(root, name, 'report.md'), 'utf8').replaceAll('\r\n', '\n'), markdown(run, report, corpus));
    assert.equal(run.results.length, attempted); assert.equal(run.plannedCases.length, planned);
    for (const result of run.results) assert.equal(result.inputSha256, sha(inputFor(corpus.cases.find(c => c.id === result.caseId))));
    if (!name.startsWith('baseline')) {
      assert.equal(run.implementationSha256, plan.implementationSha256);
      assert.equal(run.sources.length, attempted);
      for (const result of run.results) {
        assert.equal(result.promptBudget.limitBytes, 16000);
        assert.ok(result.promptBudget.promptBytes <= 16000);
      }
    } else {
      const original = require('./results/review-quality-20261018/domain/run.json');
      for (const result of run.results) assert.deepEqual(result, original.results.find(r => r.caseId === result.caseId));
    }
    if (name === 'candidate-domain') {
      assert.match(fs.readFileSync(path.join(root, name, 'report.md'), 'utf8'), /56 selected reviews were not attempted/);
      assert.equal(report.overall.detectedBugs, 21); assert.equal(report.overall.falseComments, 2);
      assert.equal(report.overall.failures, 2);
      assert.equal(run.results.find(r => r.caseId === 'seed-products-stale-cache-clean').error, 'ai-rate-limited');
    }
  });
}

test('partial comparison matches exactly the attempted cases and excludes failed controls from noise credit', () => {
  const corpus = require('./corpus.json');
  const left = read('baseline-paired', 'run'), right = read('candidate-domain', 'run');
  const comparison = qualityComparison(corpus, left, right, read('baseline-paired', 'labels'), read('candidate-domain', 'labels'));
  const saved = JSON.parse(fs.readFileSync(path.join(root, 'domain-comparison.json'), 'utf8'));
  const { coverage, ...core } = saved;
  assert.deepEqual(comparison, core);
  assert.deepEqual([coverage.plannedCandidate, coverage.attemptedCandidate, coverage.unattemptedCandidate], [97, 41, 56]);
  assert.equal(comparison.matchedSuccessful.cases, 37);
  assert.equal(comparison.matchedSuccessful.left.falseComments, 4);
  assert.equal(comparison.matchedSuccessful.right.falseComments, 2);
});
