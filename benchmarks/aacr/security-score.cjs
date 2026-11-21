'use strict';
// Scores saved AACR runs on the security set (security-set.cjs). No model calls.
// Real bugs found: a finding in the same file within ±3 lines of any member of a real bug (location-score.cjs),
// so it is a proxy, not a semantic judgment. "Found as security" also requires that finding to be a security finding. Security findings: the tool labelled the finding SECURITY or its text
// names a security term, applied the same way to every tool; those that match no real or unverifiable reference, and
// all of those on control PRs, are listed as candidate false warnings to judge.
// Usage: node benchmarks/aacr/security-score.cjs --set set.json --runs name=run.json,... [--split all|tuning|holdout]
//        [--common true|false] [--dataset file] [--out file] [--with-dropped true]
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { locates } = require('./location-score.cjs');

const SECURITY_TEXT = /secur|vulnerab|inject|\bxss\b|csrf|ssrf|travers|overflow|underflow|use[- ]after[- ]free|out[- ]of[- ]bounds|\boob\b|authenticat|authori[sz]|credential|secret|password|\btokens?\b|nonce|replay|prototype pollution|sanitiz|privilege|exploit|attacker|untrusted|denial[- ]of[- ]service|\btenant|permission|bypass|unsafe deserializ|tamper/i;
const isSecurity = f => f.category === 'SECURITY' || f.agentType === 'SECURITY' || SECURITY_TEXT.test(`${f.issue ?? ''}`);

/** Adds the candidates the verifier dropped (saved since the Phase 2 runner) back as findings: "what if nothing was dropped". */
const withDropped = run => ({ ...run, results: run.results.map(r => ({ ...r, findings: [...(r.findings ?? []),
  ...(r.verificationDecisions ?? []).filter(d => d.outcome === 'DROPPED')] })) });

function scoreRuns({ set, dataset, runs, split = 'all', common = true }) {
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const inSplit = x => split === 'all' || x.split === split;
  const securityPRs = new Set(set.prs.filter(p => p.runnable && inSplit(p)).map(p => p.caseId));
  const controls = new Set(set.controls.filter(inSplit).map(c => c.caseId));
  const done = runs.map(({ run }) => new Map(run.results.filter(r => r.status === 'COMPLETE').map(r => [r.caseId, r])));
  const wanted = [...securityPRs, ...controls];
  const considered = common ? wanted.filter(id => done.every(m => m.has(id))) : wanted;
  const refOf = (caseId, referenceId) => instances.get(caseId).referenceComments[Number(referenceId.slice(1))];
  const located = (result, caseId, referenceId, keep = () => true) => (result?.findings ?? []).some(f => keep(f) && locates(f, refOf(caseId, referenceId)));
  const realBugs = set.realBugs.filter(b => considered.includes(b.caseId));
  const byVerdict = verdict => set.references.filter(r => r.verdict === verdict && considered.includes(r.caseId));

  const columns = runs.map(({ name }, i) => {
    const result = id => done[i].get(id);
    const ran = considered.filter(id => result(id));
    const found = realBugs.filter(b => b.members.some(m => located(result(b.caseId), b.caseId, m)));
    // Stricter: the finding at the bug must itself read as a security finding.
    const foundAsSecurity = realBugs.filter(b => b.members.some(m => located(result(b.caseId), b.caseId, m, isSecurity)));
    const tally = verdict => { const refs = byVerdict(verdict).filter(r => result(r.caseId));
      return { found: refs.filter(r => located(result(r.caseId), r.caseId, r.referenceId)).length, total: refs.length }; };
    const explained = (caseId, f) => set.references.some(r => r.caseId === caseId && ['SUPPORTED', 'DUPLICATE', 'UNVERIFIABLE'].includes(r.verdict)
      && locates(f, refOf(caseId, r.referenceId)));
    const toJudge = [];
    for (const id of ran) for (const f of result(id).findings ?? []) {
      if (!isSecurity(f)) continue;
      if (controls.has(id)) toJudge.push({ caseId: id, control: true, filePath: f.filePath, lineNumber: f.lineNumber, issue: `${f.issue ?? ''}`.slice(0, 300) });
      else if (!explained(id, f)) toJudge.push({ caseId: id, control: false, filePath: f.filePath, lineNumber: f.lineNumber, issue: `${f.issue ?? ''}`.slice(0, 300) });
    }
    const findings = ran.flatMap(id => result(id).findings ?? []);
    // A fixed version with a security warning: any warning, and one that was not an undecided "Please check".
    const warned = keep => ran.filter(id => controls.has(id) && (result(id).findings ?? []).some(f => isSecurity(f) && keep(f))).length;
    return { name, securityPRsReviewed: ran.filter(id => securityPRs.has(id)).length, controlsReviewed: ran.filter(id => controls.has(id)).length,
      realBugs: { found: found.length, total: realBugs.filter(b => result(b.caseId)).length, ids: found.map(b => b.id) },
      realBugsAsSecurity: { found: foundAsSecurity.length, ids: foundAsSecurity.map(b => b.id) },
      unverifiable: tally('UNVERIFIABLE'), nonActionable: tally('NON_ACTIONABLE'),
      findings: findings.length, securityFindings: findings.filter(isSecurity).length,
      unexplainedSecurityFindings: toJudge.filter(t => !t.control).length, controlSecurityFindings: toJudge.filter(t => t.control).length,
      controlsWarned: { any: warned(() => true), confirmed: warned(f => f.confidence !== 'POSSIBLE') }, toJudge };
  });
  return { schemaVersion: 1, split, commonOnly: common, securityPRs: considered.filter(id => securityPRs.has(id)).length,
    controls: considered.filter(id => controls.has(id)).length, realBugsInScope: realBugs.length,
    perBug: realBugs.map(b => ({ id: b.id, foundBy: columns.filter(c => c.realBugs.ids.includes(b.id)).map(c => c.name) })), columns };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['set', 'runs', 'split', 'common', 'dataset', 'out', 'with-dropped']);
  if (!o.set || !o.runs) throw Error('Require --set --runs');
  const runs = o.runs.split(',').map(pair => { const [name, file] = pair.split('='); const run = read(file); return { name, run: o['with-dropped'] === 'true' ? withDropped(run) : run }; });
  const value = scoreRuns({ set: read(o.set), dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json'), runs,
    split: o.split ?? 'all', common: o.common !== 'false' });
  if (o.out) writeJson(o.out, value);
  const pair = b => `${b.found}/${b.total}`;
  const rows = [['', ...value.columns.map(c => c.name)],
    ['Security PRs / controls', ...value.columns.map(c => `${c.securityPRsReviewed} / ${c.controlsReviewed}`)],
    ['Real bugs found', ...value.columns.map(c => pair(c.realBugs))],
    ['Found as security', ...value.columns.map(c => `${c.realBugsAsSecurity.found}/${c.realBugs.total}`)],
    ['Unverifiable located', ...value.columns.map(c => pair(c.unverifiable))],
    ['Non-actionable located', ...value.columns.map(c => pair(c.nonActionable))],
    ['Findings (security)', ...value.columns.map(c => `${c.findings} (${c.securityFindings})`)],
    ['Unexplained security', ...value.columns.map(c => c.unexplainedSecurityFindings)],
    ['Security on controls', ...value.columns.map(c => c.controlSecurityFindings)],
    ['Controls warned (sure)', ...value.columns.map(c => `${c.controlsWarned.any} (${c.controlsWarned.confirmed})`)]];
  console.log(`Split ${value.split}: ${value.securityPRs} security PRs, ${value.controls} controls, ${value.realBugsInScope} real bugs`
    + (value.commonOnly ? ' (PRs every run completed)' : '') + '\n' + rows.map(r => r.map((c, i) => String(c).padEnd(i ? 16 : 26)).join('')).join('\n')
    + '\n' + value.perBug.map(b => `  ${b.id.slice(0, 40).padEnd(41)} ${b.foundBy.join(', ') || 'missed by all'}`).join('\n'));
}
module.exports = { scoreRuns, isSecurity, SECURITY_TEXT, withDropped };
