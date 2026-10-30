'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('../pr-scale/common.cjs');
const { selectReferences, sourceIndex, buildAudit, markdown, runnerHash } = require('./missed-defect-audit.cjs');

function fixture() {
  const reference = { path: 'auth.ts', side: 'right', start_line: 1, end_line: 1, category: 'Security Vulnerability' };
  const instance = { id: 'o__r@head', repository: 'o/r', headSha: 'head', baseSha: 'base', url: 'https://github.com/o/r/pull/1',
    referenceComments: [reference, { ...reference, start_line: 2, end_line: 2 }] };
  const dataset = { instances: [instance] };
  const coverage = [{ caseId: instance.id, status: 'COMPLETE', files: [{ path: 'auth.ts', status: 'REVIEWED' }] }];
  const snapshot = { caseId: instance.id, repository: instance.repository, headSha: 'head', baseSha: 'base',
    diff: 'diff --git a/auth.ts b/auth.ts\n--- a/auth.ts\n+++ b/auth.ts\n@@ -1,2 +1,2 @@\n-before\n+after\n unchanged',
    contents: { 'auth.ts': 'after\nunchanged' } };
  const selected = selectReferences(dataset, coverage, [], 2);
  const evidence = [{ path: 'auth.ts', side: 'after', lineNumber: 1, sourceLineSha256: sha('after') }];
  const annotations = { schemaVersion: 1, selected, decisions: selected.map((r, index) => ({ ...r, verdict: index ? 'DUPLICATE' : 'SUPPORTED',
    duplicateOf: index ? 'r0' : null, rationale: 'Same source occurrence.', evidence: structuredClone(evidence) })) };
  return { dataset, coverage, findings: [], selected, annotations, loadSnapshot: () => snapshot, snapshot };
}

test('selects completed unmatched security references deterministically and preserves duplicates', () => {
  const f = fixture();
  f.dataset.instances[0].referenceComments.push({ ...f.dataset.instances[0].referenceComments[0], category: 'Code Defect' });
  f.coverage.unshift({ caseId: 'failed', status: 'ERROR' });
  assert.deepEqual(selectReferences(f.dataset, f.coverage, [], 2), f.selected);
  const finding = { caseId: 'o__r@head', reviewStatus: 'COMPLETE', outcome: 'FALSE_POSITIVE', verdict: 'INCORRECT', matchedReferenceIds: ['r0'] };
  assert.equal(selectReferences(f.dataset, f.coverage, [finding], 2).length, 2);
  finding.outcome = 'MATCHES_KNOWN_ISSUE'; finding.verdict = 'SUPPORTED';
  assert.throws(() => selectReferences(f.dataset, f.coverage, [finding], 2), /Insufficient/);
});

test('tracks exact old/new coordinates, context lines and added anchors separately', () => {
  const f = fixture(), index = sourceIndex(f.snapshot);
  assert.equal(index.lines.get(JSON.stringify(['auth.ts', 'before', 1])), 'before');
  assert.equal(index.lines.get(JSON.stringify(['auth.ts', 'after', 2])), 'unchanged');
  assert.equal(index.added.has(JSON.stringify(['auth.ts', 'after', 1])), true);
  assert.equal(index.added.has(JSON.stringify(['auth.ts', 'after', 2])), false);
  f.snapshot.contents['auth.ts'] = 'contradictory\nunchanged';
  assert.throws(() => sourceIndex(f.snapshot), /Conflicting/);
});

test('counts distinct supported misses and duplicates separately without inventing a causal stage', () => {
  const report = buildAudit(fixture());
  assert.deepEqual(report.counts, { SUPPORTED: 1, DUPLICATE: 1, NON_ACTIONABLE: 0, UNVERIFIABLE: 0 });
  assert.equal(report.rows[0].diagnosis, 'UNMATCHED_WITH_CHANGED_ANCHOR_REVIEWED');
  assert.equal(report.rows[0].causalStage, 'UNKNOWN');
  assert.equal(report.rows[1].addedLocation, false);
  assert.equal(report.productionAccuracyClaim, false);
  assert.equal(report.recall, null);
  assert.equal(report.modelCalls, 0);
  assert.match(markdown(report), /not whether|does not prove/);
});

test('rejects drifted reference identity, missing evidence, forged citations and invalid duplicate roots', () => {
  const checks = [
    f => { f.dataset.instances[0].referenceComments[0].start_line = 99; },
    f => { f.annotations.decisions[0].evidence = []; },
    f => { f.annotations.decisions[0].evidence[0].sourceLineSha256 = sha('fake'); },
    f => { f.annotations.decisions[0].evidence[0].lineNumber = 1.5; },
    f => { f.annotations.decisions[1].duplicateOf = 'r1'; },
    f => { f.annotations.decisions[1].duplicateOf = 'r99'; },
    f => { f.snapshot.headSha = 'other'; },
    f => { f.snapshot.baseSha = 'other'; },
    f => { f.annotations.decisions[1] = structuredClone(f.annotations.decisions[0]); },
    f => { f.annotations.selected = [...f.annotations.selected].reverse(); },
  ];
  for (const mutate of checks) { const f = fixture(); mutate(f); assert.throws(() => buildAudit(f)); }
});

test('ignored reference files remain skipped, and malformed line ranges never become anchors', () => {
  const f = fixture();
  f.coverage[0].files[0] = { path: 'auth.ts', status: 'SKIPPED', reason: 'IGNORE_RULE' };
  f.annotations.decisions[0].verdict = 'UNVERIFIABLE'; f.annotations.decisions[1].verdict = 'UNVERIFIABLE'; f.annotations.decisions[1].duplicateOf = null;
  const report = buildAudit(f);
  assert.equal(report.rows[0].historicalFileStatus, 'SKIPPED');
  assert.equal(report.rows[0].historicalSkipReason, 'IGNORE_RULE');
  const ref = f.dataset.instances[0].referenceComments[0]; ref.end_line = 0;
  f.selected[0].referenceSha256 = sha(ref); f.annotations.selected = f.selected;
  assert.equal(buildAudit(f).rows[0].addedLocation, false);
});

test('checked-in audit retains all 20 decisions and excludes raw source, prompts and credentials', () => {
  const annotations = JSON.parse(fs.readFileSync(path.join(__dirname, 'missed-defect-audit-20261031.json'), 'utf8'));
  assert.equal(annotations.selected.length, 20);
  assert.equal(annotations.decisions.length, 20);
  assert.equal(new Set(annotations.selected.map(r => `${r.caseId}:${r.referenceId}`)).size, 20);
  for (const d of annotations.decisions) for (const e of d.evidence) {
    assert.deepEqual(Object.keys(e).sort(), ['lineNumber', 'path', 'side', 'sourceLineSha256']);
    assert.match(e.sourceLineSha256, /^[a-f0-9]{64}$/);
  }
});

test('published audit binds its source assessments and runner, keeps unknown causes and skipped references visible', () => {
  const annotations = JSON.parse(fs.readFileSync(path.join(__dirname, 'missed-defect-audit-20261031.json'), 'utf8'));
  const report = JSON.parse(fs.readFileSync(path.join(__dirname, '../evaluations/missed-defect-audit-20261031/audit.json'), 'utf8'));
  assert.equal(report.provenance.annotationsSha256, sha(annotations));
  const source = fs.readFileSync(path.join(__dirname, 'missed-defect-audit.cjs'));
  assert.equal(report.provenance.runnerSha256, runnerHash(source));
  assert.equal(runnerHash(Buffer.from(source.toString('utf8').replace(/\r?\n/g, '\r\n'))), runnerHash(source));
  assert.deepEqual(report.rows.map(r => [r.caseId, r.referenceId, r.verdict, r.evidence]),
    annotations.decisions.map(r => [r.caseId, r.referenceId, r.verdict, r.evidence]));
  assert.equal(Object.values(report.counts).reduce((a, b) => a + b), report.selectedReferences);
  for (const r of report.rows) {
    assert.equal(r.causalStage, 'UNKNOWN');
    if (r.verdict === 'DUPLICATE') assert.equal(report.rows.find(x => x.caseId === r.caseId && x.referenceId === r.duplicateOf)?.verdict, 'SUPPORTED');
  }
  assert.equal(report.rows.find(r => r.path === 'Cargo.lock')?.historicalFileStatus, 'SKIPPED');
  assert.equal(report.productionAccuracyClaim, false);
  assert.equal(report.recall, null);
  const forbidden = new Set(['text', 'referenceComments', 'sourceExcerpts', 'systemPrompt', 'userPrompt', 'apiKey', 'stdout', 'stderr']);
  const inspect = value => { if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { assert.equal(forbidden.has(k), false, k); inspect(v); } };
  inspect(report);
});
