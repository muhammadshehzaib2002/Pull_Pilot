// Offline comparison: failed reviews never count as successful quiet controls.
const fs = require('node:fs');
const path = require('node:path');
const { score, compare, findingId, quantile } = require('./lib.cjs');
const key = result => `${result.caseId}:${result.repetition}`;

function operations(run) {
  const successful = run.results.filter(r => r.status === 'ok');
  const usage = run.results.flatMap(r => r.usage || []);
  return {
    attempted: run.results.length,
    successful: successful.length,
    failures: run.results.filter(r => r.status !== 'ok').map(r => ({ caseId: r.caseId, status: r.status, error: r.error || null })),
    reportedInputTokens: usage.reduce((n, u) => n + (u.inputTokens ?? 0), 0),
    reportedOutputTokens: usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0),
    casesWithoutUsage: run.results.filter(r => !r.usage?.length).length,
    casesWithUnknownCost: run.results.filter(r => r.costUsd === null).length,
    successfulAiDurationMs: {
      median: quantile(successful.map(r => r.aiDurationMs).filter(Number.isFinite), .5),
      p95: quantile(successful.map(r => r.aiDurationMs).filter(Number.isFinite), .95),
    },
  };
}

function qualityComparison(corpus, left, right, leftLabels, rightLabels) {
  const leftReport = score(left, corpus, leftLabels), rightReport = score(right, corpus, rightLabels);
  const result = compare(left, right, leftReport, rightReport);
  const successfulRight = new Set(right.results.filter(r => r.status === 'ok').map(key));
  const matched = new Set(left.results.filter(r => r.status === 'ok' && successfulRight.has(key(r))).map(key));
  function subset(run, labels) {
    const results = run.results.filter(r => matched.has(key(r)));
    const ids = new Set(results.flatMap(r => r.findings.map((f, i) => findingId(r.caseId, r.repetition, i, f))));
    return score({ ...run, results }, corpus, { ...labels, labels: labels.labels.filter(l => ids.has(l.findingId)) }).overall;
  }
  return { ...result, accuracyComparisonAvailable: result.accuracyComparisonAvailable && matched.size > 0,
    limitations: [...result.limitations, ...(matched.size ? [] : ['No reviews succeeded on both sides; model accuracy and noise cannot be compared. Failure-inclusive recall describes operational non-delivery.'])],
    matchedSuccessful: { cases: matched.size, caseKeys: [...matched].sort(),
      left: subset(left, leftLabels), right: subset(right, rightLabels),
      explanation: 'Only reviews that succeeded on both sides. Failed/absent reviews do not demonstrate reduced noise or safe controls.' },
    operations: { left: operations(left), right: operations(right) },
  };
}

if (require.main === module) {
  try {
    const [corpusPath, leftPath, rightPath, output] = process.argv.slice(2);
    if (!output) throw new Error('Expected corpus.json left-directory right-directory output.json');
    if (fs.existsSync(output)) throw new Error('Choose a fresh comparison output');
    const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
    const result = qualityComparison(read(corpusPath), read(path.join(leftPath, 'run.json')), read(path.join(rightPath, 'run.json')),
      read(path.join(leftPath, 'labels.json')), read(path.join(rightPath, 'labels.json')));
    require('./artifact-store.cjs').writeJson(output, result);
    console.log(JSON.stringify({ paired: result.pairedCaseAttempts, matchedSuccessful: result.matchedSuccessful.cases }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { qualityComparison };
