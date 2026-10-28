'use strict';
// Regenerate sanitized reports only; this module never starts a model session.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { reportPilot, markdown } = require('./recall-pilot.cjs');
function publish({ out, store, runFile, destination }) {
  if (!['run.private.json', 'continued-run.private.json'].includes(runFile)) throw Error('Unexpected run filename');
  const plan = read(path.join(out, 'plan.private.json')), run = read(path.join(out, runFile)), dataset = read(path.join(store, 'dataset.json'));
  assert.equal(sha(dataset), plan.datasetSha256);
  if (runFile === 'continued-run.private.json') {
    const parent = read(path.join(out, 'run.private.json'));
    assert.equal(sha(parent), run.continuation.parentRunSha256);
    assert.equal(sha(parent.results), run.continuation.priorReviewResultsSha256);
    assert.deepEqual(run.results, parent.results);
    assert.deepEqual(run.sessions.slice(0, parent.sessions.length), parent.sessions);
    for (const j of parent.judgments.filter(j => j.status === 'COMPLETE')) assert.deepEqual(run.judgments.find(r => r.caseId === j.caseId), j);
  }
  assert.ok(run.sessions.length <= plan.maxSessions);
  const report = reportPilot(plan, run, dataset);
  if (run.continuation) { const { undispatchedStopReceipts, ...continuation } = run.continuation; report.continuation = continuation; }
  const inventory = { schemaVersion: 1, planSha256: sha(plan), upstream: plan.upstream, cases: plan.selected.map(row => {
    const refs = dataset.instances.find(i => i.id === row.caseId).referenceComments; assert.equal(sha(refs), row.referenceSha256);
    return { caseId: row.caseId, referenceSha256: row.referenceSha256, references: refs.map((r, i) => ({ referenceId: 'r' + i,
      category: r.category, is_ai_comment: r.is_ai_comment, path: r.path, side: r.side, start_line: r.start_line, end_line: r.end_line })) };
  }) };
  fs.mkdirSync(destination, { recursive: true }); writeJson(path.join(destination, 'report.json'), report);
  writeJson(path.join(destination, 'reference-inventory.json'), inventory);
  fs.writeFileSync(path.join(destination, 'README.md'), markdown(report)
    + '\nSee [SUMMARY.md](SUMMARY.md) for all planned PRs, including failed reviews, and [the interpretation](../../../docs/real-pr-recall-evaluation-20261029.md#results) for the conclusion.\n');
  return report;
}
if (require.main === module) {
  const opts = cliArgs(process.argv.slice(2), ['out', 'store', 'run-file', 'report-out']);
  const r = publish({ out: path.resolve(opts.out), store: path.resolve(opts.store ?? '.benchmark-datasets/aacr'), runFile: opts['run-file'] ?? 'run.private.json', destination: path.resolve(opts['report-out']) });
  console.log(JSON.stringify({ modelCalls: 0, status: r.status, sessions: r.usage.sessions, pairedCompleteAndJudged: r.pairedCompleteAndJudged }));
}
module.exports = { publish };
