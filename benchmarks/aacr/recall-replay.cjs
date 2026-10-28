'use strict';
// Revalidate saved responses through both pinned implementations. No model calls.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { read, sha, getObject, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { validateSnapshot } = require('../backend-snapshot.cjs');
const { judgeInput, validateJudgment } = require('./recall-pilot.cjs');

async function replay({ out, store, runFile = 'run.private.json' }) {
  if (!['run.private.json', 'continued-run.private.json'].includes(runFile)) throw Error('Unexpected run filename');
  const plan = read(path.join(out, 'plan.private.json')), run = read(path.join(out, runFile));
  assert.equal(run.planSha256, sha(plan)); assert.notEqual(run.status, 'RUNNING');
  const inputs = read(path.join(out, 'review-inputs.private.json')); assert.equal(sha(inputs), plan.reviewInputsSha256);
  const backends = Object.fromEntries(['baseline', 'candidate'].map(v => {
    const snapshot = validateSnapshot(path.join(out, v + '-backend')); assert.equal(sha(snapshot.manifest), sha(plan.versions[v]));
    return [v, file => require(path.join(snapshot.base, file))];
  }));
  const results = [];
  for (const [index, trial] of run.results.entries()) {
    const prefix = path.join(out, `review-${index + 1}-`), load = backends[trial.variant], input = inputs[trial.caseId];
    if (!fs.existsSync(prefix + 'DRAFT.private.json')) { results.push({ caseId: trial.caseId, variant: trial.variant, status: 'NO_SAVED_DRAFT' }); continue; }
    const { BaseAiProvider } = load('services/ai/providers/base.provider.js');
    const provider = new class extends BaseAiProvider {
      async completeJson(request) { return read(prefix + (request.completionKind === 'finding-verification' ? 'VERIFY' : 'DRAFT') + '.private.json'); }
      async analyzeCode(diff, rules, context, options) {
        const request = this.prepareReview('CODEX_PLAN', diff, rules, context, options, 4096);
        const raw = await this.reviewDraft(request, options);
        return this.verifiedReviewResponse('CODEX_PLAN', raw, diff, context, request, options);
      }
    }('');
    let findings = [], possible = [], status = 'COMPLETE', reason, validationCode;
    try {
      findings = await provider.analyzeCode(input.diff, input.rules, input.context, { verifyFindings: true, checkAdditionalFindings: false,
        keepPossibleFindings: true, reviewGuidance: input.guidance, otherChanges: input.otherChanges,
        onPossibleFindings: rows => { possible = rows; } });
    } catch (e) { status = 'FAILED'; reason = e.reason ?? 'REVIEW_VALIDATION_FAILED'; validationCode = e.validationCode ?? null; }
    assert.equal(status, trial.status, trial.caseId + ' ' + trial.variant);
    assert.deepEqual(findings, trial.confirmed); assert.deepEqual(possible, trial.possible);
    if (status === 'FAILED') { assert.equal(reason, trial.reason); assert.equal(validationCode, trial.validationCode); }
    results.push({ caseId: trial.caseId, variant: trial.variant, status: 'REPRODUCED', originalStatus: status, reason: reason ?? null, validationCode });
  }
  const dataset = read(path.join(store, 'dataset.json'));
  const judgments = [];
  for (const [index, receipt] of run.judgments.entries()) {
    const row = plan.selected.find(r => r.caseId === receipt.caseId), snapshot = getObject(store, row.snapshotSha256);
    const refs = dataset.instances.find(i => i.id === row.caseId).referenceComments;
    const { input, evidence } = judgeInput(snapshot, refs, run.results.filter(t => t.caseId === row.caseId),
      backends.candidate('services/diff-filter.service.js').DiffFilterService.splitDiffByFile);
    assert.equal(sha(input), receipt.inputSha256);
    if (receipt.responseFile && !/^continued-judge-[0-9]+\.private\.json$/.test(receipt.responseFile)) throw Error('Unexpected response filename');
    const filename = path.join(out, receipt.responseFile ?? `judge-${index + 1}.private.json`);
    if (!fs.existsSync(filename)) { judgments.push({ caseId: row.caseId, status: 'NO_SAVED_JUDGMENT' }); continue; }
    let actual;
    try { actual = validateJudgment(read(filename), input, evidence); }
    catch (e) { assert.equal(receipt.status, 'FAILED'); judgments.push({ caseId: row.caseId, status: 'REPRODUCED_VALIDATION_FAILURE', reason: e.message }); continue; }
    assert.equal(receipt.status, 'COMPLETE'); assert.deepEqual(actual.decisions, receipt.decisions); assert.deepEqual(actual.referenceDecisions, receipt.referenceDecisions);
    judgments.push({ caseId: row.caseId, status: 'REPRODUCED' });
  }
  return { schemaVersion: 1, mode: 'OFFLINE_SAVED_RESPONSE_REPLAY', modelCalls: 0, planSha256: sha(plan), runSha256: sha(run),
    reproducedTrials: results.filter(r => r.status === 'REPRODUCED').length, trialsWithoutSavedDraft: results.filter(r => r.status !== 'REPRODUCED').length,
    reproducedJudgments: judgments.filter(r => r.status === 'REPRODUCED').length, results, judgments };
}
if (require.main === module) {
  const opts = cliArgs(process.argv.slice(2), ['out', 'store', 'report', 'run-file']);
  replay({ out: path.resolve(opts.out), store: path.resolve(opts.store ?? '.benchmark-datasets/aacr'), runFile: opts['run-file'] }).then(result => {
    if (opts.report) writeJson(opts.report, result);
    console.log(JSON.stringify({ modelCalls: 0, trials: result.reproducedTrials, withoutSavedDraft: result.trialsWithoutSavedDraft, judgments: result.reproducedJudgments }));
  }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
module.exports = { replay };
