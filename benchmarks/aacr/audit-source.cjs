'use strict';
// Reading aid for source audits of AACR references. No model calls, no network.
//   show: each undecided security reference of a PR (or --refs r1,r4) with its text and the frozen source around it,
//         "+" marking lines the PR added.
//   cite: evidence entries for an audit decision, with the line hashes buildAudit checks.
// Usage: node benchmarks/aacr/audit-source.cjs show --case <id> [--refs r1,r4] [--context 25] [--decisions a.json,b.json]
//        node benchmarks/aacr/audit-source.cjs cite --case <id> --at path:after:120,path:before:88
const { read, sha, getObject, cliArgs } = require('../pr-scale/common.cjs');
const { validateSnapshot } = require('../pr-scale/snapshot-adapter.cjs');
const { sourceIndex } = require('./missed-defect-audit.cjs');

const STORE = '.benchmark-datasets/aacr';
function load(caseId) {
  const entry = read(`${STORE}/preparation.json`).cases.find(c => c.id === caseId);
  if (!entry?.snapshotSha256) throw Error(`No frozen snapshot for ${caseId}`);
  const snapshot = validateSnapshot(getObject(STORE, entry.snapshotSha256));
  return { snapshot, index: sourceIndex(snapshot), instance: read(`${STORE}/dataset.json`).instances.find(i => i.id === caseId) };
}

function addedLines(diff, file) {
  const added = new Set();
  let current = null, after = 0;
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) { current = row.slice(6); continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) { after = Number(hunk[1]); continue; }
    if (current !== file || row.startsWith('---')) continue;
    if (row.startsWith('+')) added.add(after++); else if (!row.startsWith('-') && !row.startsWith('\\')) after++;
  }
  return added;
}

function show({ caseId, refs, context = 25, decisionFiles = [] }) {
  const { snapshot, index, instance } = load(caseId);
  const decided = new Set(decisionFiles.flatMap(f => f.decisions).filter(d => d.caseId === caseId).map(d => d.referenceId));
  const wanted = instance.referenceComments.map((r, i) => ({ ...r, referenceId: `r${i}` }))
    .filter(r => refs ? refs.includes(r.referenceId) : r.category === 'Security Vulnerability' && !decided.has(r.referenceId));
  const out = [`${caseId} ${snapshot.repository}#${snapshot.prNumber} changed: ${snapshot.changedPaths.join(', ')}`];
  for (const r of wanted) {
    out.push('', `=== ${r.referenceId} ${r.category} ${r.is_ai_comment ? 'ai' : 'human'} ${r.path}:${r.start_line}-${r.end_line} (${r.side})`, r.text.trim(), '');
    const added = addedLines(snapshot.diff, r.path), body = snapshot.contents[r.path];
    const lines = typeof body === 'string' ? body.split('\n') : null;
    const from = Math.max(1, (r.start_line ?? r.end_line) - context), to = (r.end_line ?? r.start_line) + context;
    for (let n = from; n <= to; n++) {
      const text = lines ? lines[n - 1] : index.lines.get(JSON.stringify([r.path, 'after', n]));
      if (text === undefined) continue;
      out.push(`${added.has(n) ? '+' : ' '}${String(n).padStart(5)} ${text}`);
    }
    if (!lines) out.push('  (file body not frozen; lines shown are from the diff only)');
  }
  return out.join('\n');
}

function cite({ caseId, at }) {
  const { index } = load(caseId);
  return at.map(spec => {
    const m = /^(.+):(before|after):(\d+)$/.exec(spec);
    if (!m) throw Error(`Bad citation ${spec}`);
    const [, path, side, line] = m, text = index.lines.get(JSON.stringify([path, side, Number(line)]));
    if (typeof text !== 'string' || !text.trim()) throw Error(`Not a non-blank frozen source line: ${spec}`);
    return { path, side, lineNumber: Number(line), sourceLineSha256: sha(text) };
  });
}

if (require.main === module) {
  const [command, ...rest] = process.argv.slice(2);
  const o = cliArgs(rest, ['case', 'refs', 'context', 'decisions', 'at']);
  if (command === 'show') console.log(show({ caseId: o.case, refs: o.refs?.split(','), context: Number(o.context ?? 25),
    decisionFiles: (o.decisions ?? 'benchmarks/aacr/missed-defect-audit-20261031.json,benchmarks/aacr/security-reference-audit-20261114.json').split(',').map(read) }));
  else if (command === 'cite') console.log(JSON.stringify(cite({ caseId: o.case, at: o.at.split(',') }), null, 1));
  else throw Error('Use show or cite');
}
module.exports = { show, cite, addedLines };
