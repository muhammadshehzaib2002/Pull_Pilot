'use strict';
// Scores a re-run of the security-audit PRs on the audited references only: location match (same file,
// line within the reference range ±3) joined with each reference's source-audit verdict. Model-free.
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { locates } = require('./location-score.cjs');

function score({ run, dataset, audit }) {
  const results = new Map(run.results.map(r => [r.caseId, r]));
  const rows = audit.rows.map(a => {
    const r = results.get(a.caseId);
    const reference = dataset.instances.find(i => i.id === a.caseId).referenceComments[Number(a.referenceId.slice(1))];
    const located = r?.status === 'COMPLETE' ? r.findings.filter(f => locates(f, reference)) : [];
    return { caseId: a.caseId, referenceId: a.referenceId, verdict: a.verdict, duplicateOf: a.duplicateOf,
      reviewStatus: r?.status ?? 'NOT_RUN', located: located.length > 0,
      locatedConfidence: located.length ? (located.some(f => f.confidence !== 'POSSIBLE') ? 'CONFIRMED' : 'POSSIBLE') : null };
  });
  const supported = rows.filter(r => r.verdict === 'SUPPORTED' || r.verdict === 'DUPLICATE');
  const prs = [...new Set(audit.rows.map(a => a.caseId))].map(id => {
    const r = results.get(id);
    return { caseId: id, status: r?.status ?? 'NOT_RUN', findings: r?.findings?.length ?? 0,
      possible: r?.findings?.filter(f => f.confidence === 'POSSIBLE').length ?? 0 };
  });
  return { schemaVersion: 1, method: 'Location match (same file, line within reference range ±3) on audited references; a proxy, not a semantic judgment.',
    runId: run.id, model: run.cohort?.model, reviewerImplementationSha256: run.cohort?.implementationSha256,
    references: rows.length, located: rows.filter(r => r.located).length,
    supportedOrDuplicateReferences: supported.length, supportedOrDuplicateLocated: supported.filter(r => r.located).length,
    distinctSupportedDefects: rows.filter(r => r.verdict === 'SUPPORTED').length,
    distinctSupportedDefectsLocated: rows.filter(r => r.verdict === 'SUPPORTED').filter(r =>
      r.located || supported.some(d => d.duplicateOf === r.referenceId && d.caseId === r.caseId && d.located)).length,
    nonActionableOrUnverifiableLocated: rows.filter(r => !['SUPPORTED', 'DUPLICATE'].includes(r.verdict) && r.located).length,
    prs, rows };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['run', 'dataset', 'audit', 'out']);
  const value = score({ run: read(o.run), dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json'),
    audit: read(o.audit ?? 'benchmarks/evaluations/security-reference-audit-20261114/audit.json') });
  if (o.out) writeJson(o.out, value);
  console.log(JSON.stringify({ ...value, rows: undefined }, null, 2));
}
module.exports = { score };
