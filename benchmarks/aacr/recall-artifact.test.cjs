'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const directory = path.join(__dirname, '../evaluations/recall-real-pr-20261029');
const read = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));

test('published real-PR counts reproduce from sanitized per-case judgments and reference metadata', () => {
  const report = read('report.json'), inventory = read('reference-inventory.json');
  assert.equal(report.selected.length, 8); assert.equal(report.productionAccuracyClaim, false);
  const paired = report.perCase.filter(c => ['baseline', 'candidate'].every(v => c.trials.some(t => t.variant === v && t.status === 'COMPLETE')) && c.judgment.status === 'COMPLETE');
  assert.equal(report.pairedCompleteAndJudged, paired.length);
  for (const variant of ['baseline', 'candidate']) {
    const raw = { matched: 0, total: 0 }, security = { matched: 0, total: 0 }, audited = { matched: 0, total: 0 }, auditedSecurity = { matched: 0, total: 0 };
    for (const c of paired) {
      const refs = inventory.cases.find(r => r.caseId === c.caseId).references, j = c.judgment;
      const rootOf = id => { const r = j.referenceDecisions.find(r => r.findingId === id); return r.duplicateOf ?? id; };
      const matches = new Set(j.decisions.filter(d => {
        const claim = j.claims[Number(d.findingId.slice(1))]; return claim.variant === variant && claim.channel === 'confirmed' && d.verdict === 'SUPPORTED';
      }).flatMap(d => d.matchedReferenceIds));
      const roots = new Set([...matches].map(rootOf)), seenDefects = new Set(), seenSecurity = new Set();
      for (const ref of refs) {
        const defect = ['Code Defect', 'Security Vulnerability', 'Performance'].includes(ref.category);
        if (defect) { raw.total++; if (matches.has(ref.referenceId)) raw.matched++; }
        if (ref.category === 'Security Vulnerability') { security.total++; if (matches.has(ref.referenceId)) security.matched++; }
        if (j.referenceDecisions.find(r => r.findingId === ref.referenceId)?.verdict !== 'SUPPORTED') continue;
        if (defect) seenDefects.add(rootOf(ref.referenceId));
        if (ref.category === 'Security Vulnerability') seenSecurity.add(rootOf(ref.referenceId));
      }
      for (const id of seenDefects) { audited.total++; if (roots.has(id)) audited.matched++; }
      for (const id of seenSecurity) { auditedSecurity.total++; if (roots.has(id)) auditedSecurity.matched++; }
    }
    assert.deepEqual(report.metrics[variant].rawDefectReferences, raw);
    assert.deepEqual(report.metrics[variant].rawSecurityReferences, security);
    assert.deepEqual(report.metrics[variant].auditedDistinctDefects, audited);
    assert.deepEqual(report.metrics[variant].auditedDistinctSecurity, auditedSecurity);
  }
});

test('public usage reconciles, replay binds the same frozen run, and private session data is excluded', () => {
  const r = read('report.json'), replay = read('replay.json');
  assert.equal(r.usage.sessions, r.metrics.baseline.usage.sessions + r.metrics.candidate.usage.sessions + r.judgeUsage.sessions);
  assert.ok(r.usage.sessions <= 44); assert.equal(r.apiCostUsd, null);
  assert.equal(replay.planSha256, r.planSha256); assert.equal(replay.runSha256, r.runSha256); assert.equal(replay.modelCalls, 0);
  assert.equal(replay.reproducedTrials + replay.trialsWithoutSavedDraft, r.perCase.reduce((n, c) => n + c.trials.length, 0));
  const forbidden = new Set(['allowance', 'planLimitSnapshots', 'sourceExcerpts', 'referenceComments', 'stdout', 'stderr', 'systemPrompt', 'userPrompt', 'primaryUsed', 'secondaryUsed']);
  function inspect(value) { if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) { assert.equal(forbidden.has(key), false, key); inspect(child); } }
  inspect(r); inspect(replay); inspect(read('reference-inventory.json'));
});

test('all planned PRs retain the failed security review and the three missed reference defects', () => {
  const report = read('report.json'), summary = read('summary.json');
  assert.deepEqual(require('./recall-summary.cjs').summarize(report, read('reference-inventory.json')), summary);
  assert.equal(summary.auditedPRs, 8); assert.equal(summary.unauditedPRs, 0);
  for (const variant of ['baseline', 'candidate']) {
    assert.deepEqual(summary.metrics[variant].auditedDistinctDefects, { found: 3, missed: 3, total: 6 });
    assert.deepEqual(summary.metrics[variant].auditedDistinctSecurity, { found: 0, missed: 1, total: 1 });
  }
  const security = summary.defects.find(d => d.categories.includes('Security Vulnerability'));
  assert.equal(security.baseline.reviewStatus, 'FAILED'); assert.equal(security.candidate.reviewStatus, 'FAILED');
  assert.equal(read('replay.json').reproducedTrials, 16); assert.equal(read('replay.json').reproducedJudgments, 8);
});
