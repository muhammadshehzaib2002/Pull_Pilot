'use strict';
// Stage D of the security-fix set: turns pairs.json (build-pairs.cjs) into
//   - <store>/dataset.json: the answer key, one instance per case; bug cases carry the reversed fix's hunks as
//     references, fixed controls carry none. Never a review input.
//   - <store>/lock.json and --lock-out: the cases for the review runners' --lock option.
//   - --out: a set in the shape of benchmarks/aacr/security-set.v1.json, so security-score.cjs scores it unchanged.
// Split: within each language group, advisories ordered by sha256(["security-fixes-split-v1", id]); every third is
// held back, and a fixed control always shares its bug case's split. No model calls.
// Usage: node benchmarks/security-fixes/make-set.cjs [--store dir] --out set.json --lock-out lock.json
const path = require('node:path');
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');

const SPLIT_SALT = 'security-fixes-split-v1';
const UPSTREAM = { name: 'security-fixes-v1', source: 'OSV advisory archives (GHSA and CVE records with one GitHub fix commit)', pairs: 'benchmarks/security-fixes/pairs.v1.json' };

function makeSet(manifest) {
  const split = new Map();
  for (const g of [...new Set(manifest.pairs.map(p => p.group))].sort()) {
    const ids = manifest.pairs.filter(p => p.group === g).map(p => p.id).sort((a, b) => sha([SPLIT_SALT, a]).localeCompare(sha([SPLIT_SALT, b])));
    ids.forEach((id, i) => split.set(id, i % 3 === 2 ? 'holdout' : 'tuning'));
  }
  const instances = [], prs = [], references = [], realBugs = [], controls = [], cases = [];
  for (const p of manifest.pairs) {
    const [bug, control] = p.cases;
    const text = `${p.id} ${(p.cwes ?? []).join(', ')}: ${p.summary}`.trim();
    const refs = p.hunks.map(h => ({ path: h.path, text, side: 'right', start_line: h.start_line, end_line: h.end_line,
      category: 'Security Vulnerability', context: '', is_ai_comment: false, source_model: null }));
    for (const [c, referenceComments] of [[bug, refs], [control, []]]) {
      const { snapshotSha256, ...item } = c;
      instances.push({ ...item, referenceComments });
      cases.push({ id: c.id, instanceId: c.instanceId, repository: c.repository, prNumber: c.prNumber, url: c.url, language: c.language,
        sourceCommit: c.baseSha, baseSha: c.baseSha, headSha: c.headSha, snapshotSha256 });
    }
    prs.push({ caseId: bug.id, language: p.group, split: split.get(p.id), runnable: true, realBugs: 1, hint: p.hint, synthetic: p.synthetic,
      published: p.published, cwes: p.cwes });
    refs.forEach((r, i) => references.push({ caseId: bug.id, referenceId: `r${i}`, path: r.path, side: r.side, start_line: r.start_line,
      end_line: r.end_line, humanWritten: true, verdict: i === 0 ? 'SUPPORTED' : 'DUPLICATE', duplicateOf: i === 0 ? null : 'r0' }));
    realBugs.push({ id: `${bug.id}:r0`, caseId: bug.id, members: refs.map((_, i) => `r${i}`) });
    controls.push({ caseId: control.id, language: p.group, split: split.get(p.id) });
  }
  const dataset = { schemaVersion: 1, name: 'security-fixes-v1', upstream: UPSTREAM, instances };
  const lockData = { schemaVersion: 1, dataset: 'security-fixes-v1', upstream: UPSTREAM, comparisonRecipe: 'direct-range-security-fix', split: 'public-advisory-reverse-fix-pairs',
    target: cases.length, complete: true, cases, groundTruth: 'ADVISORY_FIX_HUNKS_HELD_SEPARATELY',
    labelPolicy: 'Bug case: the fix reversed (source files only). Control: the fix applied. Answer key held outside model inputs.' };
  const lock = { ...lockData, datasetSha256: sha(lockData) };
  const byGroup = {};
  for (const p of prs) byGroup[p.language] = (byGroup[p.language] ?? 0) + 1;
  const set = {
    schemaVersion: 1,
    method: 'Public security advisories (OSV/GHSA, published 2026) with exactly one GitHub fix commit. Each yields a bug case (the fix reversed, '
      + 'source files only, so tests and docs cannot reveal it) and a fixed control (the fix applied). Each bug case holds one real bug located at the '
      + `reversed fix's hunks. Split within each language by sha256(["${SPLIT_SALT}", id]); every 3rd is held back with its control. `
      + 'Reversed fixes are easier than real vulnerability-introducing changes: the removed check is visible. hint marks removed code naming a security term.',
    datasetSha256: sha(dataset),
    counts: { realBugs: realBugs.length, prs: prs.length, controls: controls.length, tuningPRs: prs.filter(p => p.split === 'tuning').length,
      holdoutPRs: prs.filter(p => p.split === 'holdout').length, withHint: prs.filter(p => p.hint).length, byLanguage: byGroup },
    prs, references, realBugs, controls,
  };
  return { dataset, lock, set };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['store', 'out', 'lock-out']);
  if (!o.out) throw Error('Require --out');
  const store = path.resolve(o.store ?? '.benchmark-datasets/security-fixes');
  const { dataset, lock, set } = makeSet(read(path.join(store, 'pairs.json')));
  writeJson(path.join(store, 'dataset.json'), dataset);
  writeJson(path.join(store, 'lock.json'), lock);
  // The fixed-context runner (benchmarks/aacr/codex.cjs) reads each case's preparation status from here.
  writeJson(path.join(store, 'preparation.json'), { schemaVersion: 1, datasetSha256: sha(dataset),
    cases: lock.cases.map(c => ({ id: c.id, status: 'FROZEN', snapshotSha256: c.snapshotSha256 })),
    summary: { total: lock.cases.length, frozen: lock.cases.length, errors: 0, pending: 0 } });
  if (o['lock-out']) writeJson(o['lock-out'], lock);
  writeJson(o.out, set);
  console.log(JSON.stringify(set.counts, null, 2));
}
module.exports = { makeSet };
