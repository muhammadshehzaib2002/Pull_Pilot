'use strict';
const fs = require('node:fs'), path = require('node:path');
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { planPilot, runPilot, reportPilot, markdown } = require('./recall-pilot.cjs');
const { summarize, markdown: summaryMarkdown } = require('./recall-summary.cjs');
const REPOSITORIES = ['mpv-player/mpv', 'cline/cline', 'ollama/ollama', 'dotnet/aspnetcore'];

function focusedPlan(plan, inputs) {
  const selected = plan.selected.filter(row => REPOSITORIES.includes(row.repository));
  if (selected.length !== 4 || new Set(selected.map(r => r.repository)).size !== 4) throw Error('Frozen follow-up cases missing');
  const selectedInputs = Object.fromEntries(selected.map(row => {
    if (!inputs[row.caseId] || sha(inputs[row.caseId]) !== row.reviewInputSha256) throw Error('Frozen review input changed');
    return [row.caseId, inputs[row.caseId]];
  }));
  const ids = new Set(selected.map(r => r.caseId));
  return { inputs: selectedInputs, plan: { ...plan, workflow: 'AACR_CITATION_CONTROL_PATH_FOLLOWUP_V1', selected,
    trials: plan.trials.filter(t => ids.has(t.caseId)), maxSessions: 20, reviewInputsSha256: sha(selectedInputs),
    followupWrapperSha256: sha(fs.readFileSync(__filename)),
    scope: 'Four previously inspected original-direction real PRs: Cline nonce delivery, Ollama input/error paths, ASP.NET exceptional cleanup, and mpv as a contrast with no supported defects in the prior bounded audit (not a guaranteed clean PR). Selected development retest, not a holdout. Both versions are newly reviewed with the same model, frozen source, rules and verification. No historical model sessions are retried or reused. Twenty sessions total including judging, existing Codex subscription only, no API fallback, stop before either plan window reaches 80% used. Same-model provisional judging. This tests the combined citation fix and generic control-path guidance; it does not isolate their semantic effects.' } };
}

function discloseUnjudged(report) {
  const evaluated = report.perCase.filter(c => c.judgment.status === 'COMPLETE').length;
  report.referenceAuditedPRs = evaluated;
  report.qualityMetricsAvailable = report.pairedCompleteAndJudged > 0;
  if (evaluated) return report;
  for (const m of Object.values(report.metrics)) {
    for (const name of ['supportedConfirmed', 'wrongConfirmed', 'unverifiableConfirmed', 'supportedPossible', 'wrongPossible', 'unverifiablePossible']) m[name] = null;
    for (const name of ['rawDefectReferences', 'rawSecurityReferences', 'humanDefectReferences', 'auditedDistinctDefects', 'auditedDistinctSecurity', 'includingPossibleAuditedDefects']) {
      m[name] = { matched: null, total: null };
    }
  }
  return report;
}

function followupMarkdown(report) {
  let text = markdown(report).replace('# Frozen real-PR latest-fixes comparison', '# Citation and control-path follow-up');
  if (!report.referenceAuditedPRs) {
    text = text.replace('**Provisional development results; no independent human verification or general accuracy claim.**',
      '**Live adjudication did not run: recall, security detection, correctness and false-warning metrics are unavailable. Counts below are unadjudicated provider-confirmed candidates, not independently confirmed bugs.**');
    text = text.replace(/^\| (Supported confirmed comments|Incorrect confirmed comments|Unverifiable confirmed comments|Incorrect worth-a-look comments|Raw defect references matched|Raw security references matched|Human defect references matched|Audited distinct defects found|Audited distinct security defects found|Audited defects including possible candidates) \|.*$/gm,
      '| $1 | Not adjudicated | Not adjudicated |');
    text = text.replace('| Confirmed findings |', '| Provider-confirmed candidates (unadjudicated) |');
  }
  return text;
}

function publish(out, store, destination) {
  const plan = read(path.join(out, 'plan.private.json')), run = read(path.join(out, 'run.private.json')), dataset = read(path.join(store, 'dataset.json'));
  if (sha(dataset) !== plan.datasetSha256) throw Error('Frozen dataset changed');
  const report = discloseUnjudged(reportPilot(plan, run, dataset));
  report.publisherSha256 = sha(fs.readFileSync(__filename));
  report.limitations[0] = 'Selected four-PR development retest of previously inspected failures/misses; not a holdout. The mpv contrast is not a guaranteed clean-PR control.';
  const inventory = { schemaVersion: 1, planSha256: sha(plan), upstream: plan.upstream, cases: plan.selected.map(row => {
    const refs = dataset.instances.find(i => i.id === row.caseId).referenceComments;
    if (sha(refs) !== row.referenceSha256) throw Error('Reference identity changed');
    return { caseId: row.caseId, referenceSha256: row.referenceSha256, references: refs.map((r, i) => ({ referenceId: 'r' + i,
      category: r.category, is_ai_comment: r.is_ai_comment, path: r.path, side: r.side, start_line: r.start_line, end_line: r.end_line })) };
  }) };
  const summary = summarize(report, inventory);
  summary.scope = `All ${plan.selected.length} planned PRs where reference adjudication completed. Failed/unattempted reviews count as undelivered findings. Unverifiable references are excluded, never presumed safe. Same-model provisional audit, not independent human verification.`;
  if (!summary.auditedPRs) {
    for (const m of Object.values(summary.metrics)) for (const key of Object.keys(m)) m[key] = { found: null, missed: null, total: null };
  }
  fs.mkdirSync(destination, { recursive: true }); writeJson(path.join(destination, 'report.json'), report);
  writeJson(path.join(destination, 'reference-inventory.json'), inventory); writeJson(path.join(destination, 'summary.json'), summary);
  fs.writeFileSync(path.join(destination, 'README.md'), followupMarkdown(report)
    + '\nSee [SUMMARY.md](SUMMARY.md) for the planned-cohort reference audit and [the analysis](../../../docs/review-recall-improvement-20261029.md) for interpretation.\n');
  fs.writeFileSync(path.join(destination, 'SUMMARY.md'), summary.auditedPRs ? summaryMarkdown(summary)
    : '# Quality audit unavailable\n\nNo live reference adjudication was dispatched before the allowance buffer stopped the run. All four PRs remain unaudited in this new cohort. Recall, security recall, missed-defect and incorrect-warning counts are unknown, not zero. The earlier cohort and the separate unchanged-answer citation recovery remain separate evidence.\n'); return report;
}

async function main() {
  const opts = cliArgs(process.argv.slice(2), ['mode', 'out', 'store', 'codex', 'report-out']);
  const out = path.resolve(opts.out), store = path.resolve(opts.store ?? '.benchmark-datasets/aacr');
  if (opts.mode === 'plan') {
    const initial = planPilot({ store, out, priorFile: '.benchmark-runs/aacr-codex-live-v7/codex-run.json' });
    const frozen = focusedPlan(initial, read(path.join(out, 'review-inputs.private.json')));
    writeJson(path.join(out, 'review-inputs.private.json'), frozen.inputs); writeJson(path.join(out, 'plan.private.json'), frozen.plan);
    console.log(JSON.stringify({ status: 'FROZEN', planSha256: sha(frozen.plan), cases: frozen.plan.selected.length, maxSessions: frozen.plan.maxSessions })); return;
  }
  if (opts.mode === 'live') {
    const plan = read(path.join(out, 'plan.private.json'));
    if (sha(fs.readFileSync(__filename)) !== plan.followupWrapperSha256) throw Error('Follow-up contract changed');
    await runPilot({ store, out, binary: opts.codex ?? 'codex.exe' });
  } else if (opts.mode !== 'report') throw Error('Expected plan/live/report');
  const report = publish(out, store, path.resolve(opts['report-out'] ?? path.join(out, 'public')));
  console.log(JSON.stringify({ status: report.status, sessions: report.usage.sessions, pairedCompleteAndJudged: report.pairedCompleteAndJudged, stopReason: report.stopReason }));
}
if (require.main === module) main().catch(e => { console.error(e.reason ?? e.message); process.exitCode = 1; });
module.exports = { focusedPlan, publish, discloseUnjudged, followupMarkdown };
