'use strict';
// Scores several saved AACR runs on the PRs every one of them completed, with the model-free location proxy
// (location-score.cjs), plus findings, silent reviews, model requests and input tokens. No model calls.
// Usage: node benchmarks/aacr/sample-compare.cjs --runs name=run.json,name=run.json [--dataset file] [--out file]
// Each run file has { results: [{ caseId, status, findings, usage }] }: claude-run.json, ocr-claude-run.json and
// pullpilot-delegate-run.json all qualify.
const { read, writeJson, cliArgs } = require('../pr-scale/common.cjs');
const { score, SLACK } = require('./location-score.cjs');

function compare(runs, dataset) {
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const done = runs.map(({ run }) => new Map(run.results.filter(r => r.status === 'COMPLETE').map(r => [r.caseId, r])));
  const common = [...done[0].keys()].filter(id => done.every(map => map.has(id))).sort();
  const columns = runs.map(({ name }, i) => {
    const results = common.map(id => done[i].get(id));
    const usage = results.flatMap(r => r.usage ?? []);
    return { name, ...score(results.map(r => ({ caseId: r.caseId, findings: r.findings ?? [] })), instances),
      possibleFindings: results.reduce((n, r) => n + (r.findings ?? []).filter(f => f.confidence === 'POSSIBLE').length, 0),
      modelRequests: usage.length, inputTokens: usage.reduce((n, u) => n + (u.inputTokens ?? 0), 0),
      cachedInputTokens: usage.reduce((n, u) => n + (u.cachedInputTokens ?? 0), 0),
      outputTokens: usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0) };
  });
  return { schemaVersion: 1, method: `Location match: same file, line within the reference range ±${SLACK}. Model-free proxy, not a semantic judgment.`,
    commonCompletedPRs: common.length, prs: common, columns };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['runs', 'dataset', 'out']);
  if (!o.runs) throw Error('Require --runs name=file,name=file');
  const runs = o.runs.split(',').map(pair => { const [name, file] = pair.split('='); return { name, run: read(file) }; });
  const value = compare(runs, read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json'));
  if (o.out) writeJson(o.out, value);
  const row = (label, f) => [label, ...value.columns.map(f)];
  const pct = b => `${b.found}/${b.total}`;
  const table = [row('', c => c.name), row('Known defects located', c => pct(c.defects)), row('Security located', c => pct(c.security)),
    row('Human-written defects', c => pct(c.humanDefects)), row('All references located', c => pct(c.all)),
    row('Findings (possible)', c => `${c.findings} (${c.possibleFindings})`), row('Findings on a reference', c => c.findingsLocatingAReference),
    row('Silent reviews', c => c.silentReviews), row('Usage records*', c => c.modelRequests),
    row('Input tokens', c => `${Math.round(c.inputTokens / 1000)}k`), row('  of which cache reads', c => `${Math.round(c.cachedInputTokens / 1000)}k`),
    row('Output tokens', c => `${Math.round(c.outputTokens / 1000)}k`)];
  console.log(`${value.commonCompletedPRs} PRs completed by every run\n` + table.map(r => r.map((cell, i) => String(cell).padEnd(i ? 18 : 24)).join('')).join('\n')
    + '\n* One per model request, except Claude Code mode, which records one per review session.');
}
module.exports = { compare };
