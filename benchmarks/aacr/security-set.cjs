'use strict';
// Builds the AACR security test set from the source audits. No model calls.
// - Every AACR "Security Vulnerability" reference with its audit verdict; a real bug is a SUPPORTED reference plus
//   the DUPLICATEs that name it, counted once.
// - A fixed tuning/holdout split of the PRs, stratified by whether a PR holds a real bug and ordered by a hash of the
//   PR id, so the split never depends on any tool's results. Fixes are tried on tuning PRs only.
// - Control PRs with no security reference, picked by hash in language round-robin, to count false security warnings.
// Usage: node benchmarks/aacr/security-set.cjs --decisions a.json,b.json[,c.json] --out set.json
//        [--lock-out lock.json] [--dataset file] [--lock file] [--controls 15] [--allow-undecided true]
const { read, sha, writeJson, cliArgs } = require('../pr-scale/common.cjs');

const SECURITY = 'Security Vulnerability';
const SPLIT_SALT = 'aacr-security-split-v1';
const VERDICTS = ['SUPPORTED', 'DUPLICATE', 'NON_ACTIONABLE', 'UNVERIFIABLE'];
const holdoutEvery = 3; // every third PR of each stratum, in hash order, is held back

const hashOrder = ids => [...ids].sort((a, b) => sha([SPLIT_SALT, a]).localeCompare(sha([SPLIT_SALT, b])));

function splitOf(ids) {
  const out = new Map();
  hashOrder(ids).forEach((id, i) => out.set(id, i % holdoutEvery === holdoutEvery - 1 ? 'holdout' : 'tuning'));
  return out;
}

function buildSet({ dataset, decisionFiles, lock, controls = 15, allowUndecided = false }) {
  const decisions = new Map();
  for (const file of decisionFiles) for (const d of file.decisions) {
    const key = `${d.caseId}:${d.referenceId}`;
    if (decisions.has(key)) throw Error(`Two audits decide ${key}`);
    decisions.set(key, d);
  }
  const snapshots = new Map(lock.cases.filter(c => c.snapshotSha256).map(c => [c.id, c]));
  const references = [];
  for (const instance of dataset.instances) instance.referenceComments.forEach((r, index) => {
    if (r.category !== SECURITY) return;
    const referenceId = `r${index}`, d = decisions.get(`${instance.id}:${referenceId}`);
    if (d && d.referenceSha256 && d.referenceSha256 !== sha(r)) throw Error(`Reference changed since audit: ${instance.id}:${referenceId}`);
    if (d && !VERDICTS.includes(d.verdict)) throw Error(`Unknown verdict ${d.verdict}`);
    references.push({ caseId: instance.id, referenceId, path: r.path, side: r.side, start_line: r.start_line, end_line: r.end_line,
      humanWritten: !r.is_ai_comment, verdict: d?.verdict ?? 'UNDECIDED', duplicateOf: d?.duplicateOf ?? null });
  });
  const undecided = references.filter(r => r.verdict === 'UNDECIDED');
  if (undecided.length && !allowUndecided) throw Error(`${undecided.length} security references have no audit verdict`);

  const realBugs = references.filter(r => r.verdict === 'SUPPORTED').map(r => ({
    id: `${r.caseId}:${r.referenceId}`, caseId: r.caseId,
    members: [r.referenceId, ...references.filter(d => d.caseId === r.caseId && d.verdict === 'DUPLICATE' && d.duplicateOf === r.referenceId).map(d => d.referenceId)] }));
  for (const d of references.filter(r => r.verdict === 'DUPLICATE'))
    if (!realBugs.some(b => b.caseId === d.caseId && b.members.includes(d.referenceId))) throw Error(`Duplicate without a supported original: ${d.caseId}:${d.referenceId}`);

  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const prIds = [...new Set(references.map(r => r.caseId))];
  const withBug = new Set(realBugs.map(b => b.caseId));
  const split = new Map([...splitOf(prIds.filter(id => withBug.has(id))), ...splitOf(prIds.filter(id => !withBug.has(id)))]);
  const prs = prIds.map(id => ({ caseId: id, language: instances.get(id).language, split: split.get(id), runnable: snapshots.has(id),
    realBugs: realBugs.filter(b => b.caseId === id).length }));

  // Controls: prepared PRs with no security reference, one language at a time so no language dominates.
  const candidates = lock.cases.filter(c => c.snapshotSha256 && !prIds.includes(c.id)
    && !instances.get(c.id)?.referenceComments.some(r => r.category === SECURITY));
  const byLanguage = new Map();
  for (const id of hashOrder(candidates.map(c => c.id))) {
    const language = instances.get(id).language;
    if (!byLanguage.has(language)) byLanguage.set(language, []);
    byLanguage.get(language).push(id);
  }
  const queues = [...byLanguage.keys()].sort().map(l => byLanguage.get(l)), picked = [];
  for (let n = 0; picked.length < controls && queues.some(q => q[n]); n++) for (const q of queues) if (q[n] && picked.length < controls) picked.push(q[n]);
  const controlSplit = splitOf(picked);

  const count = verdict => references.filter(r => r.verdict === verdict).length;
  return {
    schemaVersion: 1,
    method: 'AACR security references with source-audit verdicts. A real bug is a SUPPORTED reference and its DUPLICATEs, counted once. '
      + `Split: PRs stratified by whether they hold a real bug, ordered by sha256(["${SPLIT_SALT}", id]); every ${holdoutEvery}rd is held back. `
      + 'Fixes are tuned on tuning PRs only. Controls are prepared PRs with no security reference, so any security finding there is a candidate false warning to judge, '
      + 'not proven wrong. Model-free; the audits are agent-assisted source inspection without independent human validation.',
    datasetSha256: sha(dataset), auditSha256: decisionFiles.map(f => sha(f)),
    counts: { references: references.length, prs: prs.length, runnablePRs: prs.filter(p => p.runnable).length, realBugs: realBugs.length,
      ...Object.fromEntries(VERDICTS.map(v => [v, count(v)])), UNDECIDED: undecided.length,
      tuningPRs: prs.filter(p => p.split === 'tuning').length, holdoutPRs: prs.filter(p => p.split === 'holdout').length, controls: picked.length },
    prs, references, realBugs,
    controls: picked.map(id => ({ caseId: id, language: instances.get(id).language, split: controlSplit.get(id) })),
  };
}

/** A lock holding only the set's runnable PRs and controls, for the review runners' --lock option. */
function setLock(set, lock) {
  const ids = new Set([...set.prs.filter(p => p.runnable).map(p => p.caseId), ...set.controls.map(c => c.caseId)]);
  const { datasetSha256, ...rest } = lock;
  const data = { ...rest, target: ids.size, complete: true, cases: lock.cases.filter(c => ids.has(c.id)),
    labelPolicy: 'AACR security set v1: runnable security PRs and controls. References held outside model inputs.' };
  return { ...data, datasetSha256: sha(data) };
}

if (require.main === module) {
  const o = cliArgs(process.argv.slice(2), ['decisions', 'out', 'lock-out', 'dataset', 'lock', 'controls', 'allow-undecided']);
  if (!o.decisions || !o.out) throw Error('Require --decisions --out');
  const lock = read(o.lock ?? '.benchmark-datasets/aacr/lock.json');
  const set = buildSet({ dataset: read(o.dataset ?? '.benchmark-datasets/aacr/dataset.json'), decisionFiles: o.decisions.split(',').map(read),
    lock, controls: Number(o.controls ?? 15), allowUndecided: o['allow-undecided'] === 'true' });
  writeJson(o.out, set);
  if (o['lock-out']) writeJson(o['lock-out'], setLock(set, lock));
  console.log(JSON.stringify(set.counts, null, 2));
}
module.exports = { buildSet, setLock, splitOf, SECURITY };
