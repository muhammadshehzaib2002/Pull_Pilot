'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sha } = require('../pr-scale/common.cjs');
const { buildSet, setLock } = require('./security-set.cjs');
const { scoreRuns, isSecurity, withDropped } = require('./security-score.cjs');

const ref = (path, line, category = 'Security Vulnerability', ai = true) =>
  ({ path, text: `${path}:${line}`, side: 'right', start_line: line, end_line: line, category, is_ai_comment: ai });
const dataset = { instances: [
  { id: 'a', language: 'Go', referenceComments: [ref('x.go', 10), ref('x.go', 40), ref('y.go', 5, 'Logic Error')] },
  { id: 'b', language: 'C', referenceComments: [ref('m.c', 7, 'Security Vulnerability', false)] },
  { id: 'c', language: 'Go', referenceComments: [ref('z.go', 3, 'Logic Error')] },
  { id: 'd', language: 'C', referenceComments: [] },
] };
const decide = (caseId, referenceId, verdict, duplicateOf = null) => {
  const r = dataset.instances.find(i => i.id === caseId).referenceComments[Number(referenceId.slice(1))];
  return { caseId, referenceId, referenceSha256: sha(r), verdict, duplicateOf };
};
const decisions = { decisions: [decide('a', 'r0', 'SUPPORTED'), decide('a', 'r1', 'DUPLICATE', 'r0'), decide('b', 'r0', 'NON_ACTIONABLE')] };
const lock = { schemaVersion: 1, datasetSha256: 'old', cases: ['a', 'b', 'c', 'd'].map(id => ({ id, snapshotSha256: 'snap-' + id })) };

test('a supported reference and its duplicates form one real bug; controls have no security reference', () => {
  const set = buildSet({ dataset, decisionFiles: [decisions], lock, controls: 5 });
  assert.deepEqual(set.realBugs, [{ id: 'a:r0', caseId: 'a', members: ['r0', 'r1'] }]);
  assert.equal(set.counts.references, 3);
  assert.deepEqual(set.controls.map(c => c.caseId).sort(), ['c', 'd']);
  assert.deepEqual(set.prs.map(p => p.caseId).sort(), ['a', 'b']);
  assert.ok(set.prs.every(p => ['tuning', 'holdout'].includes(p.split)));
  assert.deepEqual(buildSet({ dataset, decisionFiles: [decisions], lock, controls: 5 }), set, 'the split is deterministic');
  assert.deepEqual(setLock(set, lock).cases.map(c => c.id).sort(), ['a', 'b', 'c', 'd']);
});

test('undecided references and orphan duplicates are refused', () => {
  const partial = { decisions: decisions.decisions.slice(0, 2) };
  assert.throws(() => buildSet({ dataset, decisionFiles: [partial], lock }), /no audit verdict/);
  assert.equal(buildSet({ dataset, decisionFiles: [partial], lock, allowUndecided: true }).counts.UNDECIDED, 1);
  assert.throws(() => buildSet({ dataset, decisionFiles: [{ decisions: [decide('a', 'r1', 'DUPLICATE', 'r0')] }], lock, allowUndecided: true }), /supported original/);
  assert.throws(() => buildSet({ dataset, decisionFiles: [decisions, decisions], lock }), /Two audits/);
});

test('scoring credits a real bug found at a duplicate and lists security findings to judge', () => {
  const set = buildSet({ dataset, decisionFiles: [decisions], lock, controls: 5 });
  const run = results => ({ results: results.map(([caseId, findings]) => ({ caseId, status: 'COMPLETE', findings })) });
  const v = scoreRuns({ set, dataset, runs: [
    { name: 'one', run: run([['a', [{ filePath: 'x.go', lineNumber: 42, issue: 'token logged' }]], ['b', []], ['c', [{ filePath: 'q.go', lineNumber: 1, issue: 'SQL injection' }]], ['d', []]]) },
    { name: 'two', run: run([['a', [{ filePath: 'x.go', lineNumber: 90, issue: 'unchecked overflow' }]], ['b', [{ filePath: 'm.c', lineNumber: 8, issue: 'style' }]], ['c', []], ['d', []]]) },
  ] });
  const [one, two] = v.columns;
  assert.deepEqual([one.realBugs.found, two.realBugs.found, one.realBugs.total], [1, 0, 1]);
  assert.deepEqual(v.perBug, [{ id: 'a:r0', foundBy: ['one'] }]);
  assert.equal(one.realBugsAsSecurity.found, 1, '"token logged" at the bug reads as a security finding');
  const plain = scoreRuns({ set, dataset, runs: [{ name: 'p', run: run([['a', [{ filePath: 'x.go', lineNumber: 42, issue: 'wrong count' }]]]) }], common: false });
  assert.deepEqual([plain.columns[0].realBugs.found, plain.columns[0].realBugsAsSecurity.found], [1, 0], 'located but not called a security issue');
  assert.deepEqual(two.nonActionable, { found: 1, total: 1 });
  assert.deepEqual([one.unexplainedSecurityFindings, one.controlSecurityFindings], [0, 1]);
  assert.deepEqual([two.unexplainedSecurityFindings, two.controlSecurityFindings], [1, 0]);
  assert.deepEqual([one.controlsWarned, two.controlsWarned], [{ any: 1, confirmed: 1 }, { any: 0, confirmed: 0 }]);
  const unsure = scoreRuns({ set, dataset, runs: [{ name: 'u', run: run([['c', [{ filePath: 'q.go', lineNumber: 1, issue: 'SQL injection', confidence: 'POSSIBLE' }]]]) }], common: false });
  assert.deepEqual(unsure.columns[0].controlsWarned, { any: 1, confirmed: 0 }, 'a "Please check" on a fixed version is counted apart');
});

test('the comparison runner pairs each bug with its fixed version and spots cases cut off by the usage limit', () => {
  const { caseOrder, cutOff } = require('../security-fixes/compare.cjs');
  const set = { prs: [{ caseId: 'a@bug', language: 'Go', split: 'tuning' }, { caseId: 'b@bug', language: 'C', split: 'tuning' }],
    controls: [{ caseId: 'a@fixed', split: 'tuning' }, { caseId: 'b@fixed', split: 'holdout' }] };
  assert.deepEqual(caseOrder(set, 'tuning'), ['b@bug', 'a@bug']);
  assert.deepEqual(caseOrder(set, 'tuning', true), ['b@bug', 'a@bug', 'a@fixed']);
  assert.deepEqual(cutOff({ results: [{ caseId: 'x', status: 'ERROR', coverage: { files: [{ reason: 'CLAUDE_CODE_PLAN_LIMIT' }] } },
    { caseId: 'y', status: 'ERROR', coverage: { files: [{ reason: 'OTHER' }] } }, { caseId: 'z', status: 'COMPLETE' }] }), ['x']);
});

test('candidates the verifier dropped can be added back offline', () => {
  const run = { results: [{ caseId: 'a', status: 'COMPLETE', findings: [], verificationDecisions: [
    { outcome: 'DROPPED', filePath: 'x.go', lineNumber: 10, issue: 'token logged' }, { outcome: 'CONFIRMED', filePath: 'x.go', lineNumber: 90, issue: 'kept' }] }] };
  assert.deepEqual(withDropped(run).results[0].findings.map(f => f.lineNumber), [10]);
});

test('only PRs every run completed are compared, unless asked otherwise', () => {
  const set = buildSet({ dataset, decisionFiles: [decisions], lock, controls: 5 });
  const runs = [{ name: 'full', run: { results: ['a', 'b', 'c', 'd'].map(caseId => ({ caseId, status: 'COMPLETE', findings: [] })) } },
    { name: 'part', run: { results: [{ caseId: 'b', status: 'COMPLETE', findings: [] }, { caseId: 'a', status: 'FAILED', findings: [] }] } }];
  assert.equal(scoreRuns({ set, dataset, runs }).securityPRs, 1);
  assert.equal(scoreRuns({ set, dataset, runs, common: false }).columns[0].securityPRsReviewed, 2);
});

test('security findings are recognised by label or by security terms, the same way for every tool', () => {
  assert.equal(isSecurity({ agentType: 'SECURITY', issue: 'x' }), true);
  assert.equal(isSecurity({ category: 'BUG', issue: 'Path traversal through ..' }), true);
  assert.equal(isSecurity({ issue: 'Off-by-one in the loop bound' }), false);
});

test('the audit reading aid marks only the lines a PR added, per file', () => {
  const { addedLines } = require('./audit-source.cjs');
  const diff = ['diff --git a/x.c b/x.c', '--- a/x.c', '+++ b/x.c', '@@ -10,3 +10,4 @@', ' keep', '-old', '+new', '+more', ' tail',
    'diff --git a/y.c b/y.c', '--- a/y.c', '+++ b/y.c', '@@ -1 +1 @@', '-a', '+b'].join('\n');
  assert.deepEqual([...addedLines(diff, 'x.c')], [11, 12]);
  assert.deepEqual([...addedLines(diff, 'y.c')], [1]);
});
