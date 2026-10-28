'use strict';
// Causal replay of unchanged saved model answers through the corrected resolver.
// No provider, model, network, source execution or historical artifact writes.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { validateSnapshot } = require('../backend-snapshot.cjs');
const root = path.resolve(__dirname, '../..');
function recover({ previous, destination }) {
  const plan = read(path.join(previous, 'plan.private.json')), run = read(path.join(previous, 'continued-run.private.json'));
  assert.equal(run.planSha256, sha(plan));
  const input = read(path.join(previous, 'review-inputs.private.json')); assert.equal(sha(input), plan.reviewInputsSha256);
  const snapshot = validateSnapshot(path.join(previous, 'candidate-backend')); assert.equal(sha(snapshot.manifest), sha(plan.versions.candidate));
  const oldBase = require(path.join(snapshot.base, 'services/ai/providers/base.provider.js')).BaseAiProvider;
  const old = Object.create(oldBase.prototype);
  const apply = require(path.join(root, 'apps/backend/dist/services/ai/finding-verification.js')).applyFindingVerification;
  const rows = [];
  for (const [index, trial] of run.results.entries()) {
    if (trial.variant !== 'candidate') continue;
    const data = input[trial.caseId], request = old.prepareReview('CODEX_PLAN', data.diff, data.rules, data.context,
      { verifyFindings: true, checkAdditionalFindings: false, keepPossibleFindings: true, reviewGuidance: data.guidance, otherChanges: data.otherChanges }, 4096);
    const draft = read(path.join(previous, `review-${index + 1}-DRAFT.private.json`));
    const findings = old.reviewResponse(draft, data.diff, data.context, request.maxContextChars);
    let result = { findings: [], possible: [] }, verdictHash = null;
    if (findings.length) {
      const verdict = read(path.join(previous, `review-${index + 1}-VERIFY.private.json`)); verdictHash = sha(verdict);
      result = apply(verdict, findings, data.diff, data.context, request.maxContextChars);
    }
    if (trial.status === 'COMPLETE') { assert.deepEqual(result.findings, trial.confirmed); assert.deepEqual(result.possible, trial.possible); }
    rows.push({ caseId: trial.caseId, oldStatus: trial.status, oldValidationCode: trial.validationCode ?? null,
      oldConfirmed: trial.confirmed.length, newStatus: 'COMPLETE', newConfirmed: result.findings.length, newPossible: result.possible.length,
      draftSha256: sha(draft), verdictSha256: verdictHash, suppliedContextLimitUnchanged: request.maxContextChars,
      recoveredFindings: trial.status === 'FAILED' ? result.findings.map(f => ({ filePath: f.filePath, lineNumber: f.lineNumber,
        agentType: f.agentType, priority: f.priority, issue: f.issue, sourceCitations: f.evidence?.references })) : [] });
  }
  const report = { schemaVersion: 1, workflow: 'UNCHANGED_ANSWER_CITATION_RECOVERY', modelCalls: 0, originalRunSha256: sha(run), originalPlanSha256: sha(plan),
    originalBackendCommit: snapshot.manifest.gitCommit, candidateImplementationSha256: require('../run.cjs').implementationHash(),
    originalCompleted: rows.filter(r => r.oldStatus === 'COMPLETE').length, correctedCompleted: rows.length,
    preservedPreviouslyComplete: rows.filter(r => r.oldStatus === 'COMPLETE').length, recoveredReviews: rows.filter(r => r.oldStatus === 'FAILED').length, rows,
    limitation: 'Saved-answer causal replay only: the exact same draft and verifier answers and original source limit are used. Recovery proves delivery behavior, not model detection or semantic accuracy. Historical artifacts remain unchanged.' };
  fs.mkdirSync(path.dirname(destination), { recursive: true }); writeJson(destination, report); return report;
}
if (require.main === module) {
  const opts = cliArgs(process.argv.slice(2), ['previous', 'out']);
  const r = recover({ previous: path.resolve(opts.previous), destination: path.resolve(opts.out) });
  console.log(JSON.stringify({ modelCalls: 0, beforeComplete: r.originalCompleted, afterComplete: r.correctedCompleted, recoveredReviews: r.recoveredReviews, preserved: r.preservedPreviouslyComplete }));
}
module.exports = { recover };
