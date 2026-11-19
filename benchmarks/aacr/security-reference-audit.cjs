'use strict';
// Offline source audit of the AACR security references the 2026-10-31 audit did not cover, on the
// PRs the 2/3 Nov re-check completed. Zero model calls; reference answers never enter a review prompt.
// Reuses the 2026-10-31 audit's citation checks (buildAudit); only the selection and snapshot source differ.
const fs = require('node:fs');
const path = require('node:path');
const { read, sha, getObject, cliArgs } = require('../pr-scale/common.cjs');
const { validateSnapshot } = require('../pr-scale/snapshot-adapter.cjs');
const { buildAudit, markdown, runnerHash } = require('./missed-defect-audit.cjs');
const { pullPilotCompleted } = require('./plain-codex-score.cjs');

/** Security references on the completed PRs that no earlier audit decision covers, in dataset order. */
function selectUnaudited(dataset, completedIds, priorDecisions) {
  const audited = new Set(priorDecisions.map(d => `${d.caseId}:${d.referenceId}`));
  const rows = [];
  for (const instance of dataset.instances) {
    if (!completedIds.has(instance.id)) continue;
    instance.referenceComments.forEach((r, index) => {
      const referenceId = `r${index}`;
      if (r.category === 'Security Vulnerability' && !audited.has(`${instance.id}:${referenceId}`)) {
        rows.push({ caseId: instance.id, referenceId, referenceSha256: sha(r) });
      }
    });
  }
  return rows;
}

function run({ store, lockFile, nov2File, nov3File, priorAuditFile, annotationsFile, datasetFile, out }) {
  const lock = read(lockFile), nov2 = read(nov2File), nov3 = read(nov3File), prior = read(priorAuditFile);
  const dataset = read(datasetFile), annotations = read(annotationsFile);
  const completed = pullPilotCompleted(lock, nov2, nov3);
  const selected = selectUnaudited(dataset, completed, prior.decisions);
  const report = buildAudit({ dataset, coverage: nov3.coverage, findings: nov3.candidates, selected, annotations,
    loadSnapshot: caseId => {
      const entry = lock.cases.find(c => c.id === caseId);
      if (!entry?.snapshotSha256) throw Error('Audit source must be a prepared lock snapshot');
      return validateSnapshot(getObject(store, entry.snapshotSha256));
    },
    provenance: { lockSha256: sha(lock), nov2ResultsSha256: sha(nov2), nov3StatusSha256: sha(nov3),
      priorAuditSha256: sha(prior), annotationsSha256: sha(annotations), datasetSha256: sha(dataset),
      runnerSha256: runnerHash(fs.readFileSync(__filename)) } });
  report.workflow = 'OFFLINE_SECURITY_REFERENCE_AUDIT';
  report.selection = `All ${selected.length} security references on the ${completed.size} PRs the 2/3 Nov re-check completed that the 2026-10-31 audit did not decide.`;
  report.limitations.push('2 Nov per-PR findings and file coverage were not saved, so historical file status is UNKNOWN for PRs outside the 3 Nov batch.');
  const destination = path.resolve(out);
  if (fs.existsSync(destination)) throw Error('Use a fresh audit output directory; previous evidence is never overwritten');
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'audit.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(destination, 'README.md'), markdown(report).replace('# Missed-reference audit', '# Security-reference audit')
    .replace(' suspected misses across ', ' security references across '), { flag: 'wx' });
  return report;
}

/** Every security reference in the dataset that no earlier audit decided, checked against the current preparation
 * snapshots. Used once the remaining PRs were prepared; no historical review coverage applies to them. */
function runRemaining({ store, priorAuditFiles, annotationsFile, datasetFile, out }) {
  const dataset = read(datasetFile), annotations = read(annotationsFile), priors = priorAuditFiles.map(read);
  const preparation = read(path.join(store, 'preparation.json'));
  const selected = selectUnaudited(dataset, new Set(dataset.instances.map(i => i.id)), priors.flatMap(p => p.decisions));
  const report = buildAudit({ dataset, coverage: [], findings: [], selected, annotations,
    loadSnapshot: caseId => {
      const entry = preparation.cases.find(c => c.id === caseId);
      if (!entry?.snapshotSha256) throw Error(`Audit source must be a prepared snapshot: ${caseId}`);
      return validateSnapshot(getObject(store, entry.snapshotSha256));
    },
    provenance: { preparationSha256: sha(preparation), priorAuditSha256: priors.map(p => sha(p)), annotationsSha256: sha(annotations),
      datasetSha256: sha(dataset), runnerSha256: runnerHash(fs.readFileSync(__filename)) } });
  report.workflow = 'OFFLINE_SECURITY_REFERENCE_AUDIT';
  report.selection = `All ${selected.length} AACR security references that the 2026-10-31 and 2026-11-14 audits did not decide, across ${report.reviewedPRs} PRs prepared on 2026-11-20.`;
  report.limitations.push('These PRs had no saved review runs, so historical file coverage is UNKNOWN.');
  const destination = path.resolve(out);
  if (fs.existsSync(destination)) throw Error('Use a fresh audit output directory; previous evidence is never overwritten');
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'audit.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(destination, 'README.md'), markdown(report).replace('# Missed-reference audit', '# Security-reference audit')
    .replace(' suspected misses across ', ' security references across '), { flag: 'wx' });
  return report;
}

if (require.main === module && process.argv[2] === 'remaining') try {
  const o = cliArgs(process.argv.slice(3), ['store', 'dataset', 'annotations', 'priors', 'out']);
  if (!o.annotations || !o.out) throw Error('Require --annotations --out');
  const r = runRemaining({ store: o.store ?? '.benchmark-datasets/aacr', datasetFile: o.dataset ?? '.benchmark-datasets/aacr/dataset.json',
    priorAuditFiles: (o.priors ?? 'benchmarks/aacr/missed-defect-audit-20261031.json,benchmarks/aacr/security-reference-audit-20261114.json').split(','),
    annotationsFile: o.annotations, out: o.out });
  console.log(JSON.stringify({ modelCalls: 0, references: r.selectedReferences, prs: r.reviewedPRs, counts: r.counts }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
else if (require.main === module) try {
  const o = cliArgs(process.argv.slice(2), ['store', 'dataset', 'annotations', 'out']);
  if (!o.annotations || !o.out) throw Error('Require --annotations --out');
  const r = run({ store: o.store ?? '.benchmark-datasets/aacr', datasetFile: o.dataset ?? '.benchmark-datasets/aacr/dataset.json',
    lockFile: 'benchmarks/aacr/prepared-lock.v1.json', nov2File: 'benchmarks/evaluations/aacr-recheck-20261102/results.json',
    nov3File: 'benchmarks/aacr/codex-status.v3.json', priorAuditFile: 'benchmarks/aacr/missed-defect-audit-20261031.json',
    annotationsFile: o.annotations, out: o.out });
  console.log(JSON.stringify({ modelCalls: 0, references: r.selectedReferences, prs: r.reviewedPRs, counts: r.counts }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
module.exports = { selectUnaudited, run, runRemaining };
