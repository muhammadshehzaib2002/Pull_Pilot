'use strict';
// Scores saved AACR runs on the security set (security-set.cjs). No model calls.
// Real bugs found: a finding in the same file within ±3 lines of any member of a real bug (location-score.cjs),
// so it is a proxy, not a semantic judgment. "Found as security" also requires that finding to be a security finding.
// Security findings (--label-mode): 'category' (default) trusts the finding's own label when it has one (Pull Pilot
// agentType, or a category) and uses the security-term text test only for unlabelled findings (OCR gives none);
// 'text' is the rule of scores before 22 November 2026: labelled SECURITY or the text names a security term.
// Security findings that match no real or unverifiable reference, and all of those on control PRs, are listed as
// candidate false warnings to judge. "Inline" is what Pull Pilot posts on the code: confirmed findings and undecided
// (POSSIBLE) SECURITY ones ("Please check"); a tool that gives no confidence posts every finding inline.
// --exclude file: [{ caseId, reason }] cases left out of every count (set defects) and listed in the output.
// Usage: node benchmarks/aacr/security-score.cjs --set set.json --runs name=run.json,... [--split all|tuning|holdout]
//        [--common true|false] [--dataset file] [--out file] [--with-dropped true] [--exclude file] [--label-mode category|text]
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { locates } = require('./location-score.cjs');

const SECURITY_TEXT = /secur|vulnerab|inject|\bxss\b|csrf|ssrf|travers|overflow|underflow|use[- ]after[- ]free|out[- ]of[- ]bounds|\boob\b|authenticat|authori[sz]|credential|secret|password|\btokens?\b|nonce|replay|prototype pollution|sanitiz|privilege|exploit|attacker|untrusted|denial[- ]of[- ]service|\btenant|permission|bypass|unsafe deserializ|tamper/i;
const SECURITY_LABEL = /secur|vulnerab/i;
const isSecurity = (f, labelMode = 'category') => {
  if (labelMode === 'text') return f.category === 'SECURITY' || f.agentType === 'SECURITY' || SECURITY_TEXT.test(`${f.issue ?? ''}`);
  if (labelMode !== 'category') throw Error(`Unknown label mode ${labelMode}`);
  const label = f.agentType ?? f.category;
  return label ? SECURITY_LABEL.test(`${label}`) : SECURITY_TEXT.test(`${f.issue ?? ''}`);
};
/** Posted on the code: confirmed, or an undecided SECURITY finding ("Please check"). No confidence field: always inline. */
const isInline = f => f.confidence !== 'POSSIBLE' || f.agentType === 'SECURITY';

/** Adds the candidates the verifier dropped (saved since the Phase 2 runner) back as findings: "what if nothing was dropped". */
const withDropped = run => ({ ...run, results: run.results.map(r => ({ ...r, findings: [...(r.findings ?? []),
  ...(r.verificationDecisions ?? []).filter(d => d.outcome === 'DROPPED')] })) });

function scoreRuns({ set, dataset, runs, split = 'all', common = true, exclude = [], labelMode = 'category' }) {
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const inSplit = x => split === 'all' || x.split === split;
  const skip = new Set(exclude.map(e => e.caseId)), isSec = f => isSecurity(f, labelMode);
  const inScope = [...set.prs.filter(p => p.runnable && inSplit(p)), ...set.controls.filter(inSplit)].map(x => x.caseId);
  const securityPRs = new Set(set.prs.filter(p => p.runnable && inSplit(p) && !skip.has(p.caseId)).map(p => p.caseId));
  const controls = new Set(set.controls.filter(c => inSplit(c) && !skip.has(c.caseId)).map(c => c.caseId));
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
    const foundAsSecurity = realBugs.filter(b => b.members.some(m => located(result(b.caseId), b.caseId, m, isSec)));
    // Main number: a security finding at the bug that is posted on the code.
    const foundInline = realBugs.filter(b => b.members.some(m => located(result(b.caseId), b.caseId, m, f => isSec(f) && isInline(f))));
    const tally = verdict => { const refs = byVerdict(verdict).filter(r => result(r.caseId));
      return { found: refs.filter(r => located(result(r.caseId), r.caseId, r.referenceId)).length, total: refs.length }; };
    const explained = (caseId, f) => set.references.some(r => r.caseId === caseId && ['SUPPORTED', 'DUPLICATE', 'UNVERIFIABLE'].includes(r.verdict)
      && locates(f, refOf(caseId, r.referenceId)));
    const toJudge = [];
    for (const id of ran) for (const f of result(id).findings ?? []) {
      if (!isSec(f)) continue;
      if (controls.has(id)) toJudge.push({ caseId: id, control: true, filePath: f.filePath, lineNumber: f.lineNumber, issue: `${f.issue ?? ''}`.slice(0, 300) });
      else if (!explained(id, f)) toJudge.push({ caseId: id, control: false, filePath: f.filePath, lineNumber: f.lineNumber, issue: `${f.issue ?? ''}`.slice(0, 300) });
    }
    const findings = ran.flatMap(id => result(id).findings ?? []);
    // A fixed version with a security warning: any warning, and one that was not an undecided "Please check".
    const warned = keep => ran.filter(id => controls.has(id) && (result(id).findings ?? []).some(f => isSec(f) && keep(f))).length;
    return { name, securityPRsReviewed: ran.filter(id => securityPRs.has(id)).length, controlsReviewed: ran.filter(id => controls.has(id)).length,
      realBugs: { found: found.length, total: realBugs.filter(b => result(b.caseId)).length, ids: found.map(b => b.id) },
      realBugsAsSecurity: { found: foundAsSecurity.length, ids: foundAsSecurity.map(b => b.id) },
      realBugsInline: { found: foundInline.length, ids: foundInline.map(b => b.id) },
      unverifiable: tally('UNVERIFIABLE'), nonActionable: tally('NON_ACTIONABLE'),
      findings: findings.length, securityFindings: findings.filter(isSec).length,
      unexplainedSecurityFindings: toJudge.filter(t => !t.control).length, controlSecurityFindings: toJudge.filter(t => t.control).length,
      controlsWarned: { any: warned(() => true), confirmed: warned(f => f.confidence !== 'POSSIBLE') }, controlsWarnedInline: warned(isInline), toJudge };
  });
  return { schemaVersion: 2, split, commonOnly: common, labelMode, excluded: exclude.filter(e => inScope.includes(e.caseId)), securityPRs: considered.filter(id => securityPRs.has(id)).length,
    controls: considered.filter(id => controls.has(id)).length, realBugsInScope: realBugs.length,
    perBug: realBugs.map(b => ({ id: b.id, foundBy: columns.filter(c => c.realBugs.ids.includes(b.id)).map(c => c.name) })), columns };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['set', 'runs', 'split', 'common', 'dataset', 'out', 'with-dropped', 'exclude', 'label-mode']);
  if (!o.set || !o.runs) throw Error('Require --set --runs');
  const runs = o.runs.split(',').map(pair => { const [name, file] = pair.split('='); const run = read(file); return { name, run: o['with-dropped'] === 'true' ? withDropped(run) : run }; });
  const value = scoreRuns({ set: read(o.set), dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json'), runs,
    split: o.split ?? 'all', common: o.common !== 'false', exclude: o.exclude ? read(o.exclude) : [], labelMode: o['label-mode'] ?? 'category' });
  if (o.out) writeJson(o.out, value);
  const pair = b => `${b.found}/${b.total}`;
  const rows = [['', ...value.columns.map(c => c.name)],
    ['Security PRs / controls', ...value.columns.map(c => `${c.securityPRsReviewed} / ${c.controlsReviewed}`)],
    ['Security comment on the code', ...value.columns.map(c => `${c.realBugsInline.found}/${c.realBugs.total}`)],
    ['Real bugs found', ...value.columns.map(c => pair(c.realBugs))],
    ['Found as security', ...value.columns.map(c => `${c.realBugsAsSecurity.found}/${c.realBugs.total}`)],
    ['Unverifiable located', ...value.columns.map(c => pair(c.unverifiable))],
    ['Non-actionable located', ...value.columns.map(c => pair(c.nonActionable))],
    ['Findings (security)', ...value.columns.map(c => `${c.findings} (${c.securityFindings})`)],
    ['Unexplained security', ...value.columns.map(c => c.unexplainedSecurityFindings)],
    ['Security on controls', ...value.columns.map(c => c.controlSecurityFindings)],
    ['Controls warned (sure)', ...value.columns.map(c => `${c.controlsWarned.any} (${c.controlsWarned.confirmed})`)],
    ['Controls warned inline', ...value.columns.map(c => c.controlsWarnedInline)]];
  console.log(`Split ${value.split}: ${value.securityPRs} security PRs, ${value.controls} controls, ${value.realBugsInScope} real bugs`
    + (value.commonOnly ? ' (PRs every run completed)' : '') + `; security by ${value.labelMode}`
    + (value.excluded.length ? `; excluded ${value.excluded.map(e => e.caseId).join(', ')}` : '') + '\n' + rows.map(r => r.map((c, i) => String(c).padEnd(i ? 16 : 30)).join('')).join('\n')
    + '\n' + value.perBug.map(b => `  ${b.id.slice(0, 40).padEnd(41)} ${b.foundBy.join(', ') || 'missed by all'}`).join('\n'));
}
module.exports = { scoreRuns, isSecurity, isInline, SECURITY_TEXT, withDropped };
