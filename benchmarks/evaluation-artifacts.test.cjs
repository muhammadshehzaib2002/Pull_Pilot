const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { score, sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const root = path.join(__dirname, 'results/review-quality-20261018');
for (const [name, corpus] of [['domain', require('./corpus.json')],
  ['pilot', require('./holdouts/public-pr-v1/corpus.json')],
  ['holdout', require('./holdouts/public-pr-v2/corpus.json')]]) {
  test(`${name} curated report is reproducible from pinned inputs and explicit source-audit decisions`, () => {
    const read = file => JSON.parse(fs.readFileSync(path.join(root, name, file + '.json'), 'utf8'));
    const run = read('run'), labels = read('labels');
    assert.deepEqual(score(run, corpus, labels), read('report'));
    for (const result of run.results) {
      assert.equal(result.inputSha256, sha(inputFor(corpus.cases.find(c => c.id === result.caseId))));
      for (const label of labels.labels.filter(l => l.caseId === result.caseId)) {
        assert.equal(label.inputSha256, result.inputSha256);
        assert.ok(result.findings.some(f => label.findingSha256 === sha(f)));
      }
    }
    if (name === 'domain') {
      assert.equal(run.plannedCases.length, 97);
      assert.equal(run.results.length, 97);
      assert.equal(run.sources.length, 98);
      assert.equal(run.results.filter(r => r.status !== 'ok').length, 2);
      assert.equal(read('report').overall.detectedBugs, 49);
      assert.equal(read('report').overall.falseComments, 7);
    }
    if (name === 'holdout') {
      assert.equal(run.results.filter(r => r.status !== 'ok').length, 1);
      assert.equal(read('report').overall.detectedBugs, 2);
      assert.equal(run.results.find(r => r.caseId === 'holdout-sindresorhus-p-map-88-bug').findings.length, 0);
      assert.equal(read('recoveries').results[0].run.results[0].status, 'ok');
    }
  });
}
