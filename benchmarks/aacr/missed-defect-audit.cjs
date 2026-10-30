'use strict';
// Offline diagnosis only. Reference answers never enter a review prompt.
const fs = require('node:fs');
const path = require('node:path');
const { read, sha, getObject, safePath, cliArgs } = require('../pr-scale/common.cjs');
const { normalize, digest } = require('./dataset.cjs');
const { validateSnapshot } = require('../pr-scale/snapshot-adapter.cjs');
const { validateLock } = require('../pr-scale/freeze.cjs');
const upstream = require('./upstream.json');

const VERDICTS = ['SUPPORTED', 'DUPLICATE', 'NON_ACTIONABLE', 'UNVERIFIABLE'];
const supportedMatch = finding => finding.verdict === 'SUPPORTED'
  && ['MATCHES_KNOWN_ISSUE', 'DUPLICATE'].includes(finding.outcome);
const key = (caseId, referenceId) => `${caseId}:${referenceId}`;
// Git may check scripts out with CRLF on Windows; fingerprint logical source.
const runnerHash = bytes => sha(bytes.toString('utf8').replace(/\r\n/g, '\n'));

function selectReferences(dataset, coverage, findings, limit = 20) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('Audit limit must be 1 through 100');
  const matched = new Set(findings.filter(f => f.reviewStatus === 'COMPLETE' && supportedMatch(f))
    .flatMap(f => (f.matchedReferenceIds ?? []).map(id => key(f.caseId, id))));
  const instances = new Map(dataset.instances.map(i => [i.id, i]));
  const rows = [];
  for (const c of coverage) {
    if (c.status !== 'COMPLETE') continue;
    const instance = instances.get(c.caseId);
    if (!instance) throw Error('Coverage case absent from pinned dataset');
    instance.referenceComments.forEach((r, index) => {
      const referenceId = `r${index}`;
      if (r.category === 'Security Vulnerability' && !matched.has(key(c.caseId, referenceId))) {
        rows.push({ caseId: c.caseId, referenceId, referenceSha256: sha(r) });
      }
    });
  }
  if (rows.length < limit) throw Error('Insufficient unmatched security references');
  return rows.slice(0, limit);
}

/** Exact LF coordinates from frozen diff and available head bodies. */
function sourceIndex(snapshot) {
  const lines = new Map(), added = new Set();
  const add = (file, side, n, text) => {
    if (!safePath(file) || !Number.isSafeInteger(n) || n < 1) throw Error('Invalid audit source coordinate');
    const id = JSON.stringify([file, side, n]);
    if (lines.has(id) && lines.get(id) !== text) throw Error('Conflicting frozen source');
    lines.set(id, text);
    return id;
  };
  let oldPath, newPath, before = null, after = null;
  const filePath = (row, prefix) => {
    const name = row.slice(4);
    if (name === '/dev/null') return null;
    // Quoted Git paths need Git's octal decoder, not JSON decoding. Fail closed.
    if (!name.startsWith(prefix) || !safePath(name.slice(2))) throw Error('Unsupported audit diff path');
    return name.slice(2);
  };
  for (const row of snapshot.diff.split('\n')) {
    if (row.startsWith('diff --git ')) { before = after = null; oldPath = newPath = null; continue; }
    if (before === null && row.startsWith('--- ')) { oldPath = filePath(row, 'a/'); continue; }
    if (before === null && row.startsWith('+++ ')) { newPath = filePath(row, 'b/'); continue; }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) { before = Number(hunk[1]); after = Number(hunk[2]); continue; }
    if (before === null) continue;
    if (row.startsWith('-')) { add(oldPath, 'before', before++, row.slice(1)); }
    else if (row.startsWith('+')) { added.add(add(newPath, 'after', after++, row.slice(1))); }
    else if (row.startsWith(' ')) { add(oldPath, 'before', before++, row.slice(1)); add(newPath, 'after', after++, row.slice(1)); }
  }
  for (const [name, content] of Object.entries(snapshot.contents)) {
    content.split('\n').forEach((text, index) => add(name, 'after', index + 1, text));
  }
  return { lines, added };
}

function buildAudit({ dataset, coverage, findings, selected, annotations, loadSnapshot, provenance = {} }) {
  if (annotations.schemaVersion !== 1 || !Array.isArray(annotations.decisions)) throw Error('Invalid audit annotations');
  if (sha(selected) !== sha(annotations.selected)) throw Error('Frozen audit selection changed');
  if (annotations.decisions.length !== selected.length) throw Error('Every selected reference needs a decision');
  if (new Set(selected.map(r => key(r.caseId, r.referenceId))).size !== selected.length) throw Error('Duplicate audit selection');
  const decisions = new Map();
  for (const d of annotations.decisions) {
    const id = key(d.caseId, d.referenceId);
    if (decisions.has(id)) throw Error('Duplicate audit decision');
    decisions.set(id, d);
  }
  const snapshots = new Map(), indexes = new Map(), rows = [];
  for (const item of selected) {
    const id = key(item.caseId, item.referenceId), d = decisions.get(id);
    const instance = dataset.instances.find(i => i.id === item.caseId);
    if (!instance || !/^r\d+$/.test(item.referenceId)) throw Error('Unknown audit reference');
    const reference = instance.referenceComments[Number(item.referenceId.slice(1))];
    if (!reference || sha(reference) !== item.referenceSha256) throw Error('Reference identity changed');
    if (!d || !VERDICTS.includes(d.verdict) || typeof d.rationale !== 'string' || !d.rationale.trim()
      || !Array.isArray(d.evidence) || !d.evidence.length || d.evidence.length > 6) throw Error('Invalid audit decision');
    if (!snapshots.has(item.caseId)) {
      const snapshot = loadSnapshot(item.caseId);
      if (snapshot.caseId !== item.caseId || snapshot.repository !== instance.repository || snapshot.headSha !== instance.headSha
        || (snapshot.provenance?.sourceCommit ?? snapshot.baseSha) !== instance.baseSha) throw Error('Snapshot association mismatch');
      snapshots.set(item.caseId, snapshot); indexes.set(item.caseId, sourceIndex(snapshot));
    }
    const snapshot = snapshots.get(item.caseId), index = indexes.get(item.caseId);
    const evidence = d.evidence.map(e => {
      const text = index.lines.get(JSON.stringify([e.path, e.side, e.lineNumber]));
      if (!Number.isSafeInteger(e.lineNumber) || !['before', 'after'].includes(e.side) || typeof text !== 'string'
        || !text.trim() || sha(text) !== e.sourceLineSha256) throw Error('Audit evidence not present in frozen source');
      return { path: e.path, side: e.side, lineNumber: e.lineNumber, sourceLineSha256: e.sourceLineSha256 };
    });
    let duplicateOf = null;
    if (d.verdict === 'DUPLICATE') {
      const original = rows.find(r => r.caseId === item.caseId && r.referenceId === d.duplicateOf);
      if (original?.verdict !== 'SUPPORTED') throw Error('Duplicate must name an earlier supported reference in the same PR');
      duplicateOf = original.referenceId;
    } else if (d.duplicateOf != null) throw Error('Only duplicate decisions may have duplicateOf');
    const c = coverage.find(c => c.caseId === item.caseId);
    const file = c?.files?.find(f => f.path === reference.path);
    const addedLocation = reference.side === 'right' && Number.isSafeInteger(reference.start_line)
      && Number.isSafeInteger(reference.end_line) && reference.start_line > 0 && reference.end_line >= reference.start_line
      && reference.end_line - reference.start_line < 10000
      && Array.from({ length: reference.end_line - reference.start_line + 1 }, (_, n) => reference.start_line + n)
        .some(n => index.added.has(JSON.stringify([reference.path, 'after', n])));
    const pathStatus = file?.status ?? 'UNKNOWN';
    const historicalFindings = findings.filter(f => f.caseId === item.caseId && f.reviewStatus === 'COMPLETE');
    rows.push({ ...item, repository: instance.repository, url: instance.url, headSha: instance.headSha,
      snapshotSha256: sha(snapshot), path: reference.path, startLine: reference.start_line, endLine: reference.end_line,
      verdict: d.verdict, duplicateOf, rationale: d.rationale, evidence, addedLocation: Boolean(addedLocation),
      historicalFileStatus: pathStatus, historicalSkipReason: file?.reason ?? null,
      frozenHeadBodyAvailable: Object.hasOwn(snapshot.contents, reference.path),
      historicalReportedFindings: historicalFindings.length,
      diagnosis: d.verdict === 'SUPPORTED' ? pathStatus === 'REVIEWED' && addedLocation
        ? 'UNMATCHED_WITH_CHANGED_ANCHOR_REVIEWED' : 'REVIEW_SCOPE_REQUIRES_INVESTIGATION' : 'NOT_A_CONFIRMED_DISTINCT_MISS',
      causalStage: 'UNKNOWN',
    });
  }
  const counts = Object.fromEntries(VERDICTS.map(v => [v, rows.filter(r => r.verdict === v).length]));
  return { schemaVersion: 1, workflow: 'OFFLINE_MISSED_REFERENCE_AUDIT', selection: `First ${selected.length} unmatched security references in the frozen completed-review coverage order; duplicates retained.`,
    modelCalls: 0, independentHumanValidation: false, productionAccuracyClaim: false, recall: null,
    provenance, selectedReferences: rows.length, reviewedPRs: new Set(rows.map(r => r.caseId)).size, counts,
    limitations: ['Development sample selected from known benchmark outcomes, not a holdout or a production accuracy estimate.',
      'Source assessment is Codex-assisted. Exact citation validation checks source presence, not semantic correctness.',
      'Unmatched references are not automatically defects. Unsupported claims and duplicates are kept visible.',
      'A reviewed changed anchor does not prove all necessary evidence reached the model. Historical model reasoning and failure stage remain unknown.',
      'The historical run used fixed context, with no native investigation, finding-verification stage, hosted scanners, queues or GitHub delivery.',
      'Current code may already address historical misses. No historical prediction, verdict or score is rewritten.'], rows };
}

const cell = value => String(value).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
function markdown(report) {
  return ['# Missed-reference audit', '',
    `${report.selectedReferences} suspected misses across ${report.reviewedPRs} PRs. Zero model calls. Provisional source assessment; no accuracy-improvement claim.`, '',
    '| Source-audit outcome | References |', '| --- | ---: |',
    ...Object.entries(report.counts).map(([v, n]) => `| ${v} | ${n} |`), '',
    '| PR / reference | Outcome | Historical file coverage | Source-backed assessment |', '| --- | --- | --- | --- |',
    ...report.rows.map(r => `| [${cell(r.repository)}](${r.url}) ${r.referenceId} | ${r.verdict}${r.duplicateOf ? ` of ${r.duplicateOf}` : ''} | ${cell(r.historicalFileStatus)}${r.historicalSkipReason ? ` (${cell(r.historicalSkipReason)})` : ''} | ${cell(r.rationale)} |`), '',
    'Every decision has checked source coordinates and line hashes in audit.json. Full third-party source, reference text, prompts and credentials are excluded.', '',
    ...report.limitations.map(l => `- ${l}`), ''].join('\n');
}

function run({ store, coverageFile, findingsFile, runFile, annotationsFile, out }) {
  const bytes = fs.readFileSync(path.join(store, 'positive_samples.json'));
  if (digest(bytes) !== upstream.sha256) throw Error('Pinned upstream dataset checksum mismatch');
  const dataset = normalize(JSON.parse(bytes)), coverage = read(coverageFile), findings = read(findingsFile), historical = read(runFile);
  const lock = validateLock(read(path.join(store, 'lock.json')));
  if (sha(historical.cohort) !== historical.cohortHash || historical.status === 'RUNNING'
    || historical.cohort.workflow !== 'CODEX_PLAN_DELEGATED_FIXED_CONTEXT' || coverage.runId !== historical.id
    || historical.cohort.datasetSha256 !== lock.datasetSha256 || sha(lock.upstream) !== sha(upstream)
    || coverage.cohortHash !== historical.cohortHash || coverage.model !== historical.cohort.model
    || findings.reviewReportSha256 !== sha(coverage) || findings.reviewerModel !== historical.cohort.model) throw Error('Historical run identity mismatch');
  const annotations = read(annotationsFile), selected = selectReferences(dataset, coverage.coverage, findings.findings);
  const report = buildAudit({ dataset, coverage: coverage.coverage, findings: findings.findings, selected, annotations,
    loadSnapshot: caseId => {
      const trial = historical.results.find(r => r.caseId === caseId);
      if (trial?.status !== 'COMPLETE' || !lock.cases.some(c => c.id === caseId && c.snapshotSha256 === trial.snapshotSha256)) throw Error('Audit source must have a completed historical review');
      const coverageRow = coverage.coverage.find(c => c.caseId === caseId);
      if (sha(trial.coverage.files) !== sha(coverageRow.files)) throw Error('Historical file coverage changed');
      return validateSnapshot(getObject(store, trial.snapshotSha256));
    }, provenance: { upstream, coverageSha256: sha(coverage), findingAdjudicationSha256: sha(findings),
      historicalRunSha256: sha(historical), historicalCohortHash: historical.cohortHash, annotationsSha256: sha(annotations),
      reviewerModel: historical.cohort.model, runnerSha256: runnerHash(fs.readFileSync(__filename)) } });
  const destination = path.resolve(out);
  if (fs.existsSync(destination)) throw Error('Use a fresh audit output directory; previous evidence is never overwritten');
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'audit.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(path.join(destination, 'README.md'), markdown(report), { flag: 'wx' });
  return report;
}

if (require.main === module) try {
  const opts = cliArgs(process.argv.slice(2), ['store', 'coverage', 'findings', 'run', 'annotations', 'out']);
  if (!opts.run || !opts.annotations || !opts.out) throw Error('Require --run --annotations --out');
  const r = run({ store: opts.store ?? '.benchmark-datasets/aacr', coverageFile: opts.coverage ?? 'benchmarks/aacr/codex-status.v2.json',
    findingsFile: opts.findings ?? 'benchmarks/aacr/claude-adjudication-status.v1.json', runFile: opts.run, annotationsFile: opts.annotations, out: opts.out });
  console.log(JSON.stringify({ modelCalls: 0, references: r.selectedReferences, counts: r.counts }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
module.exports = { selectReferences, sourceIndex, buildAudit, markdown, run, runnerHash };
