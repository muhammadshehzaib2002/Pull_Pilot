'use strict';
// Model-free AACR comparison: a finding "locates" a reference when it names the same file and a
// line within the reference's range (±3). A recall proxy for comparing runs, not a semantic match.
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { DEFECT_CATEGORIES } = require('./category-report.cjs');

const SLACK = 3;
const locates = (f, r) => r.side !== 'left' && f.filePath === r.path &&
  f.lineNumber >= r.start_line - SLACK && f.lineNumber <= (r.end_line ?? r.start_line) + SLACK;
const bucket = () => ({ found: 0, total: 0 });

/** cases: [{ caseId, findings: [{ filePath, lineNumber }] }] reviewed to completion. */
function score(cases, instances) {
  const out = { reviews: cases.length, silentReviews: 0, findings: 0, findingsLocatingAReference: 0,
    all: bucket(), defects: bucket(), humanDefects: bucket(), security: bucket() };
  for (const c of cases) {
    const refs = instances.get(c.caseId)?.referenceComments ?? [];
    if (!c.findings.length) out.silentReviews++;
    out.findings += c.findings.length;
    out.findingsLocatingAReference += c.findings.filter(f => refs.some(r => locates(f, r))).length;
    for (const r of refs) {
      const hit = c.findings.some(f => locates(f, r));
      const add = key => { out[key].total++; if (hit) out[key].found++; };
      add('all');
      if (DEFECT_CATEGORIES.includes(r.category)) { add('defects'); if (!r.is_ai_comment) add('humanDefects'); }
      if (r.category === 'Security Vulnerability') add('security');
    }
  }
  return out;
}

/** Compares an older published status with a newer run on the PRs both completed. */
function compare(oldStatus, newRun, dataset) {
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const oldDone = new Set(oldStatus.coverage.filter(c => c.status === 'COMPLETE').map(c => c.caseId));
  const newDone = new Map(newRun.results.filter(r => r.status === 'COMPLETE').map(r => [r.caseId, r]));
  const common = [...oldDone].filter(id => newDone.has(id)).sort();
  const oldCases = common.map(caseId => ({ caseId, findings: oldStatus.candidates.filter(c => c.caseId === caseId) }));
  const newCases = common.map(caseId => ({ caseId, findings: newDone.get(caseId).findings }));
  const confirmedOnly = newCases.map(c => ({ ...c, findings: c.findings.filter(f => f.confidence !== 'POSSIBLE') }));
  return { schemaVersion: 1, method: `Location match: same file, line within the reference range ±${SLACK}. Model-free proxy, not a semantic judgment.`,
    commonCompletedPRs: common.length, previous: score(oldCases, instances), current: score(newCases, instances),
    currentConfirmedOnly: score(confirmedOnly, instances) };
}

if (require.main === module) {
  const opts = cliArgs(process.argv.slice(2), ['old', 'new', 'dataset', 'out']);
  if (!opts.old || !opts.new || !opts.dataset || !opts.out) throw Error('Require --old --new --dataset --out');
  const value = compare(read(opts.old), read(opts.new), read(opts.dataset));
  writeJson(opts.out, value);
  console.log(JSON.stringify({ ...value, method: undefined }, null, 2));
}
module.exports = { locates, score, compare, SLACK };
