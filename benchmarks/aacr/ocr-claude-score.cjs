'use strict';
// Pull Pilot (claude.cjs) vs Alibaba OCR delegation mode (ocr-delegate-claude.cjs), same Claude model,
// scored only on the AACR PRs both completed, with the model-free location proxy from location-score.cjs.
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { score, locates, SLACK } = require('./location-score.cjs');

function tokens(results) {
  const t = { inputTokens: 0, outputTokens: 0 };
  for (const r of results) for (const u of r.usage ?? []) { t.inputTokens += u.inputTokens ?? 0; t.outputTokens += u.outputTokens ?? 0; }
  return t;
}

function report({ pullPilotRun, ocrRun, dataset }) {
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const done = run => new Map(run.results.filter(r => r.status === 'COMPLETE').map(r => [r.caseId, r]));
  const pp = done(pullPilotRun), ocr = done(ocrRun);
  const common = [...pp.keys()].filter(id => ocr.has(id)).sort();
  const cases = map => common.map(caseId => ({ caseId, findings: map.get(caseId).findings ?? [] }));
  const ppCases = cases(pp), ocrCases = cases(ocr);
  // Which references each tool located, so "only Pull Pilot" / "only OCR" can be listed.
  const hits = list => new Set(list.flatMap(c => (instances.get(c.caseId)?.referenceComments ?? []).map((r, i) => [r, i])
    .filter(([r]) => c.findings.some(f => locates(f, r))).map(([, i]) => `${c.caseId}#${i}`)));
  const ppHits = hits(ppCases), ocrHits = hits(ocrCases);
  const security = id => { const [caseId, i] = id.split('#'); return instances.get(caseId).referenceComments[Number(i)].category === 'Security Vulnerability'; };
  return { schemaVersion: 1, method: `Location match: same file, line within the reference range ±${SLACK}. Model-free proxy, not a semantic judgment.`,
    model: ocrRun.model, plannedPRs: { pullPilot: pullPilotRun.planned?.length ?? null, ocr: ocrRun.plannedPRs.length },
    completedPRs: { pullPilot: pp.size, ocr: ocr.size, both: common.length },
    failed: { pullPilot: pullPilotRun.results.filter(r => r.status !== 'COMPLETE').map(r => ({ caseId: r.caseId, status: r.status, reason: r.reason ?? null })),
      ocr: ocrRun.results.filter(r => r.status !== 'COMPLETE').map(r => ({ caseId: r.caseId, reason: r.reason })) },
    pullPilot: { ...score(ppCases, instances), confirmedOnly: score(ppCases.map(c => ({ ...c, findings: c.findings.filter(f => f.confidence !== 'POSSIBLE') })), instances),
      tokensOnCommonPRs: tokens(common.map(id => pp.get(id))) },
    ocr: { ...score(ocrCases, instances), tokensOnCommonPRs: tokens(common.map(id => ocr.get(id))),
      flaggedToolCalls: common.reduce((n, id) => n + (ocr.get(id).outsideRepoTools?.length ?? 0), 0) },
    referencesLocated: { both: [...ppHits].filter(h => ocrHits.has(h)).length,
      onlyPullPilot: [...ppHits].filter(h => !ocrHits.has(h)).length, onlyOcr: [...ocrHits].filter(h => !ppHits.has(h)).length,
      securityOnlyPullPilot: [...ppHits].filter(h => !ocrHits.has(h) && security(h)), securityOnlyOcr: [...ocrHits].filter(h => !ppHits.has(h) && security(h)) } };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['pullpilot', 'ocr', 'dataset', 'out']);
  if (!o.pullpilot || !o.ocr) throw Error('Require --pullpilot <claude-run.json> --ocr <ocr-claude-run.json>');
  const value = report({ pullPilotRun: read(o.pullpilot), ocrRun: read(o.ocr), dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json') });
  if (o.out) writeJson(o.out, value);
  console.log(JSON.stringify(value, null, 2));
}
module.exports = { report };
