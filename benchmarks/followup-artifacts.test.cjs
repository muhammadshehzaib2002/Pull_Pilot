const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { score, markdown, sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const plan = require('./evaluations/quality-followup-20261019-plan.json');
const root = path.join(__dirname, 'results/quality-followup-20261019');
for (const [name, phase, attempted] of [['fresh', 'fresh', 4], ['async-development', 'async', 2],
  ['candidate-domain', 'domain', 20], ['baseline-domain', 'domain', 97]]) {
  test(`${name} preserves the partial cohort, exact inputs and reproducible audit`, () => {
    const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, '..', plan.phases[phase].corpus), 'utf8'));
    const read = file => JSON.parse(fs.readFileSync(path.join(root, name, file + '.json'), 'utf8'));
    const run = read('run'), labels = read('labels'), report = read('report');
    assert.deepEqual(score(run, corpus, labels), report);
    assert.equal(fs.readFileSync(path.join(root, name, 'report.md'), 'utf8').replaceAll('\r\n', '\n'), markdown(run, report, corpus));
    assert.equal(run.plannedCases.length, plan.phases[phase].plannedCases.length);
    assert.equal(run.results.length, attempted);
    for (const result of run.results) assert.equal(result.inputSha256, sha(inputFor(corpus.cases.find(c => c.id === result.caseId))));
    if (name !== 'baseline-domain') {
      assert.equal(run.implementationSha256, plan.implementationSha256);
      assert.equal(run.sources.length, attempted);
      for (const result of run.results) assert.equal(result.promptBudget.limitBytes, 16000);
    }
    if (name === 'candidate-domain') {
      assert.match(fs.readFileSync(path.join(root, name, 'report.md'), 'utf8'), /77 selected reviews were not attempted/);
      assert.equal(report.overall.failures, 3);
      assert.equal(report.overall.falseComments, 1);
    }
  });
}
