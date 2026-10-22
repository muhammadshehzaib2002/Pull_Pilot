const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { corpusHash, sha, score } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const { qualityComparison } = require('./quality-comparison.cjs');
const corpus = require('./corpus.json');
const directory = path.join(__dirname, 'results/alibaba-pilot-20261022');
const read = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));

test('published Alibaba pilot retains exact inputs, provider failures and unattempted controls', () => {
  const native = read('pullpilot/run.json'), vendor = read('alibaba/run.json');
  for (const run of [native, vendor]) {
    assert.equal(run.corpusSha256, corpusHash(corpus)); assert.equal(run.plannedCases.length, 8);
    assert.equal(run.results.length, 6); assert.equal(run.model, 'gemini-2.5-flash');
    assert.equal(run.results.some(row => row.caseId.includes('test-cases')), false);
    for (const row of run.results) assert.equal(row.inputSha256, sha(inputFor(corpus.cases.find(item => item.id === row.caseId))));
  }
  assert.equal(native.results.find(row => row.caseId === 'seed-orders-price-snapshot-clean').error, 'ai-rate-limited');
  assert.equal(native.results.find(row => row.caseId === 'seed-orders-double-restock-clean').status, 'error');
  assert.equal(vendor.results.at(-1).status, 'error');
  assert.equal(vendor.results.at(-1).vendorRetryReport.total_retries, 5);
  assert.deepEqual(vendor.results.at(-1).usage, []);
});
test('published findings and explicit source-audit labels reproduce the comparison without keyword scoring', () => {
  const native = read('pullpilot/run.json'), vendor = read('alibaba/run.json');
  const left = read('pullpilot/labels.json'), right = read('alibaba/labels.json');
  assert.match(left.reviewer, /independent human review pending/);
  assert.ok([...left.labels, ...right.labels].every(label => label.rationale.length > 30 && label.verdict !== 'pending'));
  for (const [run, labels] of [[native, left], [vendor, right]]) {
    const report = score(run, corpus, labels);
    assert.equal(report.overall.detectedBugs, 3); assert.equal(report.overall.duplicateComments, 1);
    assert.equal(report.overall.falseComments, 0); assert.equal(report.overall.costUsd, null);
  }
  assert.deepEqual(qualityComparison(corpus, native, vendor, left, right), read('comparison.json'));
  assert.equal(read('comparison.json').matchedSuccessful.cases, 4);
});
