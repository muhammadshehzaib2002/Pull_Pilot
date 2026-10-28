'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { focusedPlan, discloseUnjudged } = require('./recall-followup.cjs');
const { sha } = require('../pr-scale/common.cjs');
test('focused follow-up freezes four explicit development PRs with identical variant inputs and a lower total cap', () => {
  const repos = ['mpv-player/mpv', 'cline/cline', 'ollama/ollama', 'dotnet/aspnetcore', 'extra/repo'];
  const inputs = Object.fromEntries(repos.map(repository => [repository, { diff: repository }]));
  const plan = { selected: repos.map(repository => ({ repository, caseId: repository, reviewInputSha256: sha(inputs[repository]) })),
    trials: repos.flatMap(caseId => ['baseline', 'candidate'].map(variant => ({ caseId, variant }))) };
  const result = focusedPlan(plan, inputs);
  assert.equal(result.plan.selected.length, 4); assert.equal(result.plan.trials.length, 8); assert.equal(result.plan.maxSessions, 20);
  assert.equal(result.plan.reviewInputsSha256, sha(result.inputs)); assert.equal(Object.hasOwn(result.inputs, 'extra/repo'), false);
  assert.deepEqual(result.plan.trials.slice(0, 2).map(t => result.inputs[t.caseId]), [inputs[repos[0]], inputs[repos[0]]]);
  assert.equal(plan.selected.length, 5);
  assert.throws(() => focusedPlan({ ...plan, selected: plan.selected.slice(0, 3) }, inputs), /missing/);
  assert.throws(() => focusedPlan(plan, { ...inputs, 'cline/cline': { diff: 'changed' } }), /input changed/);
});
test('an allowance stop before judging reports unknown quality, not zero false warnings or zero missed bugs', () => {
  const m = { confirmed: 5, wrongConfirmed: 0, supportedConfirmed: 0, rawDefectReferences: { matched: 0, total: 0 } };
  const r = discloseUnjudged({ pairedCompleteAndJudged: 0, perCase: [{ judgment: { status: 'FAILED' } }], metrics: { candidate: m } });
  assert.equal(r.qualityMetricsAvailable, false); assert.equal(r.referenceAuditedPRs, 0);
  assert.equal(r.metrics.candidate.confirmed, 5); assert.equal(r.metrics.candidate.wrongConfirmed, null);
  assert.deepEqual(r.metrics.candidate.rawDefectReferences, { matched: null, total: null });
});
test('saved live follow-up retains candidates without converting the missing judge into an accuracy claim', () => {
  const fs = require('node:fs'), path = require('node:path');
  const directory = path.join(__dirname, '../evaluations/recall-improvement-20261029');
  const read = file => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
  const r = read('report.json'), replay = read('replay.json'), summary = read('summary.json');
  assert.equal(r.status, 'PARTIAL'); assert.equal(r.stopReason, 'CODEX_ALLOWANCE_BUFFER');
  assert.equal(r.qualityMetricsAvailable, false); assert.equal(r.referenceAuditedPRs, 0);
  assert.equal(r.metrics.baseline.complete, 4); assert.equal(r.metrics.candidate.complete, 4);
  assert.equal(r.metrics.baseline.confirmed, 3); assert.equal(r.metrics.candidate.confirmed, 5);
  assert.equal(r.metrics.candidate.wrongConfirmed, null); assert.equal(summary.metrics.candidate.auditedDistinctDefects.missed, null);
  assert.equal(summary.auditedPRs, 0); assert.equal(summary.unauditedPRs, 4);
  assert.equal(r.usage.sessions, 13); assert.equal(r.usage.unconfirmedSessions, 0); assert.ok(r.usage.sessions <= 20);
  assert.equal(replay.runSha256, r.runSha256); assert.equal(replay.planSha256, r.planSha256);
  assert.equal(replay.reproducedTrials, 8); assert.equal(replay.modelCalls, 0);
  assert.match(fs.readFileSync(path.join(directory, 'README.md'), 'utf8'), /Live adjudication did not run/);
});
