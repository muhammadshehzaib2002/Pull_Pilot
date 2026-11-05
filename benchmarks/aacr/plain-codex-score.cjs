'use strict';
// Scores a plain-Codex run on exactly the PRs the saved Pull Pilot re-check completed (2 + 3 Nov), next to its totals.
// Pull Pilot's 2 Nov per-PR findings were lost, so only totals compare there; overlap uses the 32 PRs in codex-status.v3.
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { score, compare } = require('./location-score.cjs');

function sum(a, b) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = typeof a[k] === 'number' ? a[k] + b[k] : { found: a[k].found + b[k].found, total: a[k].total + b[k].total };
  return out;
}

function pullPilotCompleted(lock, nov2, nov3) {
  const attempted = lock.cases.slice(0, nov2.execution.attemptedPRs).map(c => c.id);
  const failed2 = new Set(nov2.execution.failed.map(f => f.caseId));
  const done3 = new Set(nov3.coverage.filter(c => c.status === 'COMPLETE').map(c => c.caseId));
  return new Set([...attempted.filter(id => !failed2.has(id)), ...done3]);
}

function report({ lock, nov2, nov3Results, nov3Status, plainRun, dataset }) {
  const ids = pullPilotCompleted(lock, nov2, nov3Status);
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const plainDone = plainRun.results.filter(r => r.status === 'COMPLETE');
  const shared = plainDone.filter(r => ids.has(r.caseId));
  const pullPilot = sum(nov2.allCompletedPRs, nov3Results.thisRunAllCompleted);
  const plain = score(shared.map(r => ({ caseId: r.caseId, findings: r.findings })), instances);
  return { schemaVersion: 1, pullPilotCompletedPRs: ids.size, plainCompletedOfThose: shared.length,
    sameDenominators: shared.length === ids.size && plain.defects.total === pullPilot.defects.total,
    pullPilot, plainCodex: plain,
    plainOnlyPRs: plainDone.filter(r => !ids.has(r.caseId)).map(r => r.caseId),
    plainFailed: plainRun.results.filter(r => r.status !== 'COMPLETE').map(r => ({ caseId: r.caseId, reason: r.reason })),
    overlapOnNov3: compare(nov3Status, plainRun, dataset) };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['run', 'dataset', 'out']);
  const value = report({ lock: read('benchmarks/aacr/prepared-lock.v1.json'), nov2: read('benchmarks/evaluations/aacr-recheck-20261102/results.json'),
    nov3Results: read('benchmarks/evaluations/aacr-recheck-completion-20261103/results.json'), nov3Status: read('benchmarks/aacr/codex-status.v3.json'),
    plainRun: read(o.run), dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json') });
  if (o.out) writeJson(o.out, value);
  console.log(JSON.stringify({ ...value, overlapOnNov3: undefined }, null, 2));
}
module.exports = { sum, pullPilotCompleted, report };
