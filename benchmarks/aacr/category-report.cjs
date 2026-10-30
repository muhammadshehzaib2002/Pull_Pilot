'use strict';
// Splits AACR recall by issue kind and by who wrote the reference, so style tips and AI-written
// references stop hiding the score that matters: real defects found on completed reviews.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const DEFECT_CATEGORIES = ['Code Defect', 'Security Vulnerability', 'Performance'];

const caseKey = (item, commit) => {
  const [owner, repo] = item.githubPrUrl.split('github.com/')[1].split('/');
  return `${owner}__${repo}@${commit}`;
};

/** Reference comments per case id, under both commits a case may be keyed by. */
function indexDataset(dataset) {
  const byCase = new Map();
  for (const item of dataset) for (const commit of [item.source_commit, item.target_commit]) byCase.set(caseKey(item, commit), item);
  return byCase;
}

function bucket() { return { found: 0, total: 0, recall: null }; }
function finish(groups) {
  for (const group of Object.values(groups)) group.recall = group.total ? Number((group.found / group.total).toFixed(4)) : null;
  return groups;
}

/** Recall by category, by author and for defects only, over the completed cases; matches come from adjudicated findings. */
function buildCategoryReport({ dataset, findings, completedCases, coverage }) {
  const byCase = indexDataset(dataset);
  const matched = new Map();
  for (const finding of findings) {
    if (finding.reviewStatus && finding.reviewStatus !== 'COMPLETE') continue;
    // Rejected/undecided claims cannot earn reference-match credit, even when
    // an imported artifact accidentally retains stale reference IDs.
    if (!['MATCHES_KNOWN_ISSUE', 'DUPLICATE'].includes(finding.outcome)
      || finding.verdict !== undefined && finding.verdict !== 'SUPPORTED') continue;
    for (const id of finding.matchedReferenceIds ?? []) {
      const index = Number(/^r(\d+)$/.exec(id)?.[1]);
      if (Number.isInteger(index)) matched.set(finding.caseId, (matched.get(finding.caseId) ?? new Set()).add(index));
    }
  }
  const categories = {}, authors = { human: bucket(), ai: bucket() }, scope = { all: bucket(), defectsOnly: bucket(), humanDefectsOnly: bucket() };
  const perCase = new Map();
  const referenceCoverage = coverage ? { reviewed: 0, skipped: 0, failed: 0, pending: 0, unknown: 0 } : null;
  for (const caseId of completedCases) {
    const item = byCase.get(caseId);
    if (!item) throw new Error(`Unknown case ${caseId}`);
    item.comments.forEach((comment, index) => {
      if (referenceCoverage) {
        const file = coverage.find(c => c.caseId === caseId)?.files?.find(f => f.path === comment.path);
        const status = file?.status === 'REVIEWED' ? 'reviewed' : file?.status === 'SKIPPED' ? 'skipped'
          : file?.status === 'FAILED' ? 'failed' : file?.status === 'PENDING' ? 'pending' : 'unknown';
        referenceCoverage[status]++;
      }
      const found = matched.get(caseId)?.has(index) ? 1 : 0;
      const defect = DEFECT_CATEGORIES.includes(comment.category);
      const groups = [categories[comment.category] ??= bucket(), comment.is_ai_comment ? authors.ai : authors.human, scope.all,
        ...(defect ? [scope.defectsOnly] : []), ...(defect && !comment.is_ai_comment ? [scope.humanDefectsOnly] : [])];
      for (const group of groups) { group.total++; group.found += found; }
    });
    perCase.set(caseId, 0);
  }
  const outcomes = {};
  for (const finding of findings) {
    if (finding.reviewStatus && finding.reviewStatus !== 'COMPLETE') continue;
    if (perCase.has(finding.caseId)) perCase.set(finding.caseId, perCase.get(finding.caseId) + 1);
    outcomes[finding.outcome] = (outcomes[finding.outcome] ?? 0) + 1;
  }
  const findingCount = [...perCase.values()].reduce((sum, value) => sum + value, 0);
  return { version: 1, completedCases: completedCases.length, scope: finish(scope), categories: finish(categories), authors: finish(authors),
    silentCases: [...perCase.values()].filter(value => value === 0).length,
    findingsPerCase: completedCases.length ? Number((findingCount / completedCases.length).toFixed(2)) : null,
    referencesPerCase: completedCases.length ? Number((scope.all.total / completedCases.length).toFixed(2)) : null, outcomes,
    ...(referenceCoverage ? { referenceCoverage } : {}) };
}

const percent = group => group.recall === null ? 'n/a' : `${(group.recall * 100).toFixed(1)}%`;
function markdown(report) {
  const row = (label, group) => `| ${label} | ${group.found} | ${group.total} | ${percent(group)} |`;
  return [`# AACR recall by issue kind`, '',
    `Completed reviews: ${report.completedCases}. Silent reviews (no finding at all): ${report.silentCases}.`,
    `Findings per review: ${report.findingsPerCase}; reference comments per review: ${report.referencesPerCase}.`, '',
    '| Scope | Found | References | Recall |', '| --- | ---: | ---: | ---: |',
    row('Defects only (code defect, security, performance)', report.scope.defectsOnly),
    row('Human-written defects only', report.scope.humanDefectsOnly), row('All references', report.scope.all), '',
    '| Category | Found | References | Recall |', '| --- | ---: | ---: | ---: |',
    ...Object.entries(report.categories).sort((a, b) => b[1].total - a[1].total).map(([name, group]) => row(name, group)), '',
    '| Written by | Found | References | Recall |', '| --- | ---: | ---: | ---: |', row('Human', report.authors.human), row('AI tool', report.authors.ai), '',
    `Finding outcomes: ${Object.entries(report.outcomes).map(([name, count]) => `${name} ${count}`).join(', ') || 'none'}.`,
    'Matches are model-assisted adjudications, not human verification. Duplicate references are not merged.',
    'Reference matching is not audited defect recall: references may be pre-existing issues, speculative advice or incorrect.',
    ...(report.referenceCoverage ? ['', 'Reference locations by historical file coverage: '
      + Object.entries(report.referenceCoverage).map(([status, count]) => `${status} ${count}`).join(', ') + '.',
      'These counts describe files, not whether every referenced line or necessary contract reached the model. Raw denominators above are unchanged.'] : []), ''].join('\n');
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!/^--(dataset|status|coverage|out)$/.test(argv[i]) || !argv[i + 1]) throw new Error('Usage: --dataset <positive_samples.json> --status <adjudication-status.json> --coverage <codex-status.json> [--out <dir>]');
    out[argv[i].slice(2)] = argv[i + 1];
  }
  if (!out.dataset || !out.status || !out.coverage) throw new Error('--dataset, --status and --coverage are required');
  return out;
}

function main() {
  const options = args(process.argv.slice(2));
  const bytes = fs.readFileSync(options.dataset);
  const pinned = JSON.parse(fs.readFileSync(path.join(__dirname, 'upstream.json'), 'utf8')).sha256;
  if (createHash('sha256').update(bytes).digest('hex') !== pinned) throw new Error('Dataset does not match the pinned upstream.json SHA-256');
  const coverage = JSON.parse(fs.readFileSync(options.coverage, 'utf8')).coverage;
  const report = buildCategoryReport({ dataset: JSON.parse(bytes), findings: JSON.parse(fs.readFileSync(options.status, 'utf8')).findings,
    completedCases: coverage.filter(item => item.status === 'COMPLETE').map(item => item.caseId), coverage });
  if (options.out) {
    fs.mkdirSync(options.out, { recursive: true });
    fs.writeFileSync(path.join(options.out, 'category-report.json'), JSON.stringify(report, null, 2) + '\n');
    fs.writeFileSync(path.join(options.out, 'category-report.md'), markdown(report));
  }
  process.stdout.write(markdown(report));
}

if (require.main === module) try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
module.exports = { DEFECT_CATEGORIES, buildCategoryReport, markdown };
