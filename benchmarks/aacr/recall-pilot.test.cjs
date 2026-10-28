'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectPanel, judgeInput, validateJudgment, reportPilot, usageTotals, publicJudgment } = require('./recall-pilot.cjs');
const { sha } = require('../pr-scale/common.cjs');

test('selection is deterministic, stratified and excludes failed, skipped and multi-group reviews', () => {
  const security = Array.from({ length: 7 }, (_, i) => ({ caseId: 's' + i, repository: 'repo/' + i, language: 'lang' + i,
    groups: 1, skipped: false, priorStatus: 'COMPLETE', securityReferences: 1, priorFindings: 0, humanDefectReferences: 0 }));
  const quiet = { ...security[0], caseId: 'quiet', repository: 'repo/quiet', securityReferences: 0 };
  const human = { ...quiet, caseId: 'human', repository: 'repo/human', priorFindings: 1, humanDefectReferences: 1 };
  const rows = [...security, quiet, human, { ...quiet, caseId: 'bad', groups: 3 }, { ...quiet, caseId: 'failed', priorStatus: 'ERROR' }];
  const selected = selectPanel(rows);
  assert.deepEqual(selected, selectPanel([...rows].reverse()));
  assert.equal(selected.length, 8); assert.equal(new Set(selected.map(r => r.repository)).size, 8);
  assert.equal(selected.filter(r => r.stratum === 'SECURITY_REFERENCE').length, 6);
  assert.equal(selected.at(-2).caseId, 'quiet'); assert.equal(selected.at(-1).caseId, 'human');
});

const e = { path: 'a.js', side: 'after', lineNumber: 1, text: 'danger(input);' };
const evidence = new Map([[JSON.stringify(['a.js', 'after', 1]), e.text]]);
const decision = (id, overrides = {}) => ({ findingId: id, verdict: 'SUPPORTED', duplicateOf: null, matchedReferenceIds: [], rationale: 'Introduced unsafe input use.', evidence: [e], ...overrides });
const input = { findings: [{ findingId: 'f0' }], referenceComments: [{ referenceId: 'r0' }, { referenceId: 'r1' }] };

test('judgment must assess every reference, cite exact source, and cannot match refuted advice', () => {
  const raw = { schemaVersion: 1, decisions: [decision('f0', { matchedReferenceIds: ['r0'] })], referenceDecisions: [decision('r0'), decision('r1', { verdict: 'INCORRECT' })] };
  assert.equal(validateJudgment(raw, input, evidence).referenceDecisions.length, 2);
  assert.throws(() => validateJudgment({ ...raw, referenceDecisions: [decision('r0')] }, input, evidence), /Incomplete/);
  assert.throws(() => validateJudgment({ ...raw, decisions: [decision('f0', { matchedReferenceIds: ['r1'] })] }, input, evidence), /unsupported reference/);
  assert.throws(() => validateJudgment({ ...raw, decisions: [decision('f0', { evidence: [{ ...e, text: 'invented();' }] })] }, input, evidence), /not present/);
});

test('a silent review still supplies source for judging all reference issues; review identity is hidden', () => {
  const snapshot = { caseId: 'case', repository: 'r/r', baseSha: 'a', headSha: 'b', diff: '', changedPaths: ['a.js'],
    contents: { 'a.js': e.text }, availability: { missingSourceFiles: 0 } };
  const refs = [{ path: 'a.js', start_line: 1, text: 'Injected input', category: 'Security Vulnerability' }];
  const data = judgeInput(snapshot, refs, [{ variant: 'baseline', confirmed: [], possible: [] }], () => []);
  assert.equal(data.input.findings.length, 0); assert.equal(data.input.referenceComments.length, 1);
  assert.equal(data.evidence.get(JSON.stringify(['a.js', 'after', 1])), e.text);
  const withClaim = judgeInput(snapshot, refs, [{ variant: 'candidate', confirmed: [{ filePath: 'a.js', lineNumber: 1, issue: 'bug' }], possible: [] }], () => []);
  assert.equal(JSON.stringify(withClaim.input).includes('candidate'), false);
  assert.equal(withClaim.claims[0].variant, 'candidate');
});

function fixture() {
  const plan = { selected: [{ caseId: 'case', url: 'https://example.com/pr' }, { caseId: 'failed' }], versions: { baseline: { gitCommit: 'old' }, candidate: { gitCommit: 'new' } } };
  const trial = (variant, overrides = {}) => ({ caseId: 'case', variant, status: 'COMPLETE', durationMs: 10, confirmed: [], possible: [], ...overrides });
  const refs = [{ category: 'Security Vulnerability', is_ai_comment: false }, { category: 'Security Vulnerability', is_ai_comment: true },
    { category: 'Security Vulnerability', is_ai_comment: true }];
  const run = { planSha256: sha(plan), status: 'PARTIAL', auth: { cliVersion: 'test' }, sessions: [],
    results: [trial('baseline'), trial('candidate', { possible: [{ issue: 'worth a look' }] }),
      trial('candidate', { caseId: 'failed', status: 'FAILED', reason: 'TIMEOUT', confirmed: [{ issue: 'saved' }] })],
    judgments: [{ caseId: 'case', status: 'COMPLETE', claims: [{ variant: 'candidate', channel: 'possible' }],
      decisions: [decision('f0', { matchedReferenceIds: ['r1'] })], referenceDecisions: [decision('r0'), decision('r1', { duplicateOf: 'r0' }), decision('r2', { verdict: 'INCORRECT' })] }] };
  return { plan, run, dataset: { instances: [{ id: 'case', referenceComments: refs }] } };
}
test('possible candidates cannot inflate confirmed recall; duplicate references have one audited root; failures stay visible', () => {
  const { plan, run, dataset } = fixture(), report = reportPilot(plan, run, dataset), m = report.metrics.candidate;
  assert.equal(report.pairedCompleteAndJudged, 1);
  assert.deepEqual(m.rawSecurityReferences, { matched: 0, total: 3 });
  assert.deepEqual(m.auditedDistinctSecurity, { matched: 0, total: 1 });
  assert.deepEqual(m.includingPossibleAuditedDefects, { matched: 1, total: 1 });
  assert.equal(m.failed, 1); assert.equal(m.unjudgedFindings, 1); assert.equal(m.silentComplete, 0);
  assert.equal(report.metrics.baseline.unattempted, 1);
});
test('confirmed semantic matches count by distinct audited root while raw reference counts retain duplicates', () => {
  const { plan, run, dataset } = fixture(); run.results[1].confirmed = run.results[1].possible; run.results[1].possible = [];
  run.judgments[0].claims[0].channel = 'confirmed';
  const m = reportPilot(plan, run, dataset).metrics.candidate;
  assert.deepEqual(m.auditedDistinctDefects, { matched: 1, total: 1 });
  assert.deepEqual(m.rawSecurityReferences, { matched: 1, total: 3 });
});
test('usage retains unconfirmed sessions and public judgment contains citation hashes without source lines', () => {
  const usage = usageTotals([{ status: 'COMPLETE', usage: [{ inputTokens: 12, outputTokens: 3, cachedInputTokens: 4 }] }, { status: 'UNCONFIRMED' }]);
  assert.equal(usage.sessions, 2); assert.equal(usage.unconfirmedSessions, 1); assert.equal(usage.inputTokens, 12);
  const out = publicJudgment({ status: 'COMPLETE', decisions: [decision('f0')], referenceDecisions: [decision('r0')] });
  assert.equal(JSON.stringify(out).includes(e.text), false); assert.equal(out.decisions[0].evidence[0].sourceLineSha256, sha(e.text));
});

test('planned-cohort summary counts failed reviews as undelivered and keeps possible suggestions separate', () => {
  const { summarize } = require('./recall-summary.cjs');
  const make = (caseId, failed) => ({ caseId, trials: [{ variant: 'baseline', status: failed ? 'FAILED' : 'COMPLETE' }, { variant: 'candidate', status: 'COMPLETE' }],
    judgment: { status: 'COMPLETE', claims: [{ variant: 'baseline', channel: 'confirmed' }, { variant: 'candidate', channel: failed ? 'possible' : 'confirmed' }],
      decisions: [decision('f0', { matchedReferenceIds: ['r0'] }), decision('f1', { matchedReferenceIds: ['r0'] })], referenceDecisions: [decision('r0')] } });
  const report = { planSha256: 'hash', selected: [{}, {}], perCase: [make('a', false), make('b', true)] };
  const inventory = { planSha256: 'hash', cases: ['a', 'b'].map(caseId => ({ caseId, references: [{ referenceId: 'r0', category: 'Security Vulnerability' }] })) };
  const result = summarize(report, inventory);
  assert.equal(result.auditedPRs, 2);
  assert.deepEqual(result.metrics.baseline.auditedDistinctDefects, { found: 1, missed: 1, total: 2 });
  assert.deepEqual(result.metrics.candidate.auditedDistinctDefects, { found: 1, missed: 1, total: 2 });
  assert.deepEqual(result.metrics.candidate.includingPossibleDefects, { found: 2, missed: 0, total: 2 });
  report.perCase[1].judgment.status = 'FAILED';
  assert.equal(summarize(report, inventory).unauditedPRs, 1);
});
