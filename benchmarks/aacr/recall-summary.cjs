'use strict';
// Report-only supplement: failed reviews remain in the planned-cohort denominator.
const fs = require('node:fs');
const path = require('node:path');
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const DEFECTS = new Set(['Code Defect', 'Security Vulnerability', 'Performance']);
function summarize(report, inventory) {
  if (inventory.planSha256 !== report.planSha256) throw Error('Reference metadata belongs to another panel');
  const result = { schemaVersion: 1, reportSha256: sha(report), planSha256: report.planSha256, plannedPRs: report.selected.length,
    auditedPRs: 0, unauditedPRs: 0, referenceOutcomes: {}, defects: [], metrics: {} };
  for (const variant of ['baseline', 'candidate']) result.metrics[variant] = { auditedDistinctDefects: { found: 0, missed: 0, total: 0 },
    auditedDistinctSecurity: { found: 0, missed: 0, total: 0 }, includingPossibleDefects: { found: 0, missed: 0, total: 0 } };
  for (const row of report.perCase) {
    const j = row.judgment;
    if (j.status !== 'COMPLETE') { result.unauditedPRs++; continue; }
    result.auditedPRs++;
    const refs = inventory.cases.find(r => r.caseId === row.caseId)?.references;
    if (!refs || refs.length !== j.referenceDecisions.length) throw Error('Reference inventory incomplete');
    const byId = new Map(j.referenceDecisions.map(d => [d.findingId, d]));
    const rootOf = id => { const d = byId.get(id); if (!d) throw Error('Unknown reference'); return d.duplicateOf ?? id; };
    const roots = new Map();
    for (const ref of refs) {
      const d = byId.get(ref.referenceId); result.referenceOutcomes[d.verdict] = (result.referenceOutcomes[d.verdict] ?? 0) + 1;
      if (!DEFECTS.has(ref.category) || d.verdict !== 'SUPPORTED') continue;
      const root = rootOf(ref.referenceId);
      const item = roots.get(root) ?? { caseId: row.caseId, url: row.url, referenceId: root, categories: [], referenceIds: [],
        rationale: byId.get(root).rationale, evidence: byId.get(root).evidence };
      item.categories = [...new Set([...item.categories, ref.category])]; item.referenceIds.push(ref.referenceId); roots.set(root, item);
    }
    for (const variant of ['baseline', 'candidate']) {
      const trial = row.trials.find(t => t.variant === variant), matched = new Set(), possible = new Set();
      // Incomplete outputs were not delivered as a completed review.
      if (trial?.status === 'COMPLETE') for (const d of j.decisions) {
        const claim = j.claims[Number(d.findingId.slice(1))];
        if (claim.variant !== variant || d.verdict !== 'SUPPORTED') continue;
        for (const id of d.matchedReferenceIds) (claim.channel === 'confirmed' ? matched : possible).add(rootOf(id));
      }
      for (const item of roots.values()) {
        const found = matched.has(item.referenceId), combined = found || possible.has(item.referenceId);
        item[variant] = { reviewStatus: trial?.status ?? 'UNATTEMPTED', confirmed: found, possibleOnly: !found && combined };
        for (const [include, bucket, hit] of [[true, result.metrics[variant].auditedDistinctDefects, found],
          [item.categories.includes('Security Vulnerability'), result.metrics[variant].auditedDistinctSecurity, found],
          [true, result.metrics[variant].includingPossibleDefects, combined]]) {
          if (include) { bucket.total++; bucket[hit ? 'found' : 'missed']++; }
        }
      }
    }
    result.defects.push(...roots.values());
  }
  result.scope = 'All eight planned PRs where reference adjudication completed. Failed/unattempted reviews count as undelivered findings, with status retained. Unknown reference judgments are excluded, never presumed safe. Same-model provisional reference audit; not independent human validation.';
  return result;
}
function markdown(s) {
  const b = s.metrics.baseline, c = s.metrics.candidate;
  return ['# Results across the planned PR panel', '', s.scope, '', `Reference-audited PRs: ${s.auditedPRs}/${s.plannedPRs}; unaudited: ${s.unauditedPRs}.`, '',
    '| Metric | Before | Latest fixes |', '| --- | ---: | ---: |',
    `| Audited distinct defects found | ${b.auditedDistinctDefects.found}/${b.auditedDistinctDefects.total} | ${c.auditedDistinctDefects.found}/${c.auditedDistinctDefects.total} |`,
    `| Audited distinct defects missed/undelivered | ${b.auditedDistinctDefects.missed} | ${c.auditedDistinctDefects.missed} |`,
    `| Audited distinct security defects found | ${b.auditedDistinctSecurity.found}/${b.auditedDistinctSecurity.total} | ${c.auditedDistinctSecurity.found}/${c.auditedDistinctSecurity.total} |`,
    `| Audited distinct security defects missed/undelivered | ${b.auditedDistinctSecurity.missed} | ${c.auditedDistinctSecurity.missed} |`, '',
    'The paired-complete metrics, incorrect comments, timing and usage remain in README.md/report.json. Possible candidates do not increase confirmed recall. See summary.json for individual supported reference root causes and per-version delivery status.', ''].join('\n');
}
if (require.main === module) {
  const opts = cliArgs(process.argv.slice(2), ['report-dir']); const directory = path.resolve(opts['report-dir']);
  const result = summarize(read(path.join(directory, 'report.json')), read(path.join(directory, 'reference-inventory.json')));
  writeJson(path.join(directory, 'summary.json'), result); fs.writeFileSync(path.join(directory, 'SUMMARY.md'), markdown(result));
  console.log(JSON.stringify({ auditedPRs: result.auditedPRs, unauditedPRs: result.unauditedPRs, metrics: result.metrics }));
}
module.exports = { summarize, markdown };
