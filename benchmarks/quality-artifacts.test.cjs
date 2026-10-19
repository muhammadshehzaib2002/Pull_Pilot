const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { score, sha, corpusHash, markdown } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const { qualityComparison } = require('./quality-comparison.cjs');
const root = path.join(__dirname, 'results/quality-comparison-20261019');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const corpora = {
  development: require('./corpora/quality-development-20261019.json'),
  confirmation: require('./holdouts/quality-confirmation-20261019/corpus.json'),
};

for (const phase of ['development', 'confirmation']) {
  test(`${phase} published quality comparison reproduces its audit, paired inputs and failure-aware metrics`, () => {
    const corpus = corpora[phase];
    const runs = {}, labels = {};
    for (const side of ['baseline', 'candidate']) {
      const base = path.join(root, `${side}-${phase}`);
      const run = read(path.join(base, 'run.json')), audit = read(path.join(base, 'labels.json'));
      assert.equal(run.corpusSha256, corpusHash(corpus));
      assert.deepEqual(score(run, corpus, audit), read(path.join(base, 'report.json')));
      assert.equal(fs.readFileSync(path.join(base, 'report.md'), 'utf8').replaceAll('\r\n', '\n'), markdown(run, score(run, corpus, audit), corpus));
      assert.match(audit.reviewer, /human (?:adjudication|review) pending/);
      for (const result of run.results) {
        assert.equal(result.inputSha256, sha(inputFor(corpus.cases.find(c => c.id === result.caseId))));
        for (const label of audit.labels.filter(l => l.caseId === result.caseId)) {
          assert.equal(label.inputSha256, result.inputSha256);
          assert.ok(result.findings.some(f => sha(f) === label.findingSha256));
        }
      }
      runs[side] = run; labels[side] = audit;
    }
    assert.deepEqual(qualityComparison(corpus, runs.baseline, runs.candidate, labels.baseline, labels.candidate),
      read(path.join(root, `${phase}-comparison.json`)));
    if (phase === 'development') {
      assert.equal(runs.candidate.results.length, 16);
      assert.equal(new Set(runs.candidate.sources.map(s => s.caseId)).size, 16);
      assert.equal(runs.candidate.sources.length, 16); // No favorable replacement replay.
      assert.equal(runs.candidate.results.filter(r => r.status !== 'ok').length, 2);
      for (const id of ['seed-products-variant-price-clean', 'seed-products-literal-search-clean'])
        assert.notEqual(runs.candidate.results.find(r => r.caseId === id).status, 'ok');
    } else {
      const freeze = require('./holdouts/quality-confirmation-20261019/freeze.json');
      assert.equal(runs.candidate.implementationSha256, freeze.implementationSha256);
      assert.ok(Date.parse(freeze.frozenAt) < Date.parse(runs.baseline.startedAt));
      assert.ok(Date.parse(freeze.frozenAt) < Date.parse(runs.candidate.startedAt));
      assert.equal(runs.candidate.results.filter(r => r.status === 'ok').length, 0);
      assert.equal(runs.candidate.sources.length, 4);
      assert.equal(read(path.join(root, 'confirmation-comparison.json')).accuracyComparisonAvailable, false);
      assert.match(fs.readFileSync(path.join(root, 'candidate-confirmation/report.md'), 'utf8'), /NO SUCCESSFUL AI REVIEWS/);
    }
  });
}

test('cached development predictions remain identical to the original public audit artifacts', () => {
  const run = read(path.join(root, 'baseline-development/run.json'));
  for (const source of run.sources) {
    const original = read(path.join(__dirname, '..', source.source, 'run.json'));
    assert.equal(source.sourceRunSha256, sha(original));
    const current = run.results.find(r => r.caseId === source.caseId);
    assert.deepEqual(current, original.results.find(r => r.caseId === source.caseId));
  }
});
