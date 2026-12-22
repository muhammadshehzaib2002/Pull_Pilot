'use strict';

// Deterministic: the skeptic's model is always a fake `ask`; no provider is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const skeptic = require('./skeptic.cjs');
const { main } = require('./main.cjs');
const { makeRepo, write, sink, tempConfigDir } = require('./fixtures.cjs');

const SOURCE = ['const avg = (sum, count) =>', '  sum / count;', 'module.exports = avg;', ''].join('\n');
const readFile = async path => (path === 'app.js' ? SOURCE : null);
const finding = (over = {}) => ({ filePath: 'app.js', lineNumber: 2, agentType: 'BUG', priority: 'HIGH',
  issue: 'Division by zero when count is 0', suggestion: 'Guard count before dividing', ...over });
const cite = (over = {}) => ({ path: 'app.js', startLine: 1, endLine: 2, quote: 'sum / count', kind: 'guard', ...over });
const answer = verdicts => async () => ({ verdicts });

test('the score combines claim strength, verdict, corroboration and cited evidence', () => {
  const high = finding();
  assert.equal(skeptic.scoreFinding({ finding: high, verdict: 'upheld' }).confidence, 0.75);
  assert.equal(skeptic.scoreFinding({ finding: high, verdict: 'upheld', citedCounterEvidence: true }).confidence, 0.85);
  assert.equal(skeptic.scoreFinding({ finding: high, verdict: 'weakened' }).confidence, 0.38);
  assert.equal(skeptic.scoreFinding({ finding: high, verdict: 'refuted' }).confidence, 0.11);
  assert.equal(skeptic.scoreFinding({ finding: { ...high, corroborated: true }, verdict: 'weakened' }).confidence, 0.48);
  assert.equal(skeptic.scoreFinding({ finding: high, verdict: 'upheld', evidenceValid: false }).confidence, 0);
  assert.equal(skeptic.scoreFinding({ finding: high, proven: true }).confidence, 1);
  assert.equal(skeptic.scoreFinding({ finding: { ...high, priority: 'CRITICAL', corroborated: true }, verdict: 'upheld', citedCounterEvidence: true }).confidence, 1);
});

test('evidence must exist in the file: bad line, unreadable file, fabricated quote', async () => {
  const check = f => skeptic.checkFinderEvidence(f, readFile, new Map());
  assert.equal((await check(finding())).valid, true);
  assert.match((await check(finding({ lineNumber: 99 }))).reason, /line 99 does not exist/);
  assert.match((await check(finding({ filePath: 'ghost.js' }))).reason, /cannot be read/);
  assert.equal((await check(finding({ issue: 'Bad: `sum / count` divides' }))).valid, true);
  assert.match((await check(finding({ issue: 'Bad: `const avg = (sum, count) => sum / 0;` divides' }))).reason, /quoted code/);
  // Quoted text that is the proposed fix is not evidence and is not checked.
  assert.equal((await check(finding({ issue: 'Use `if (!count) return 0;`', suggestion: 'Add `if (!count) return 0;`' }))).valid, true);
  assert.match((await check(finding({ evidence: { references: [{ path: 'app.js', lineNumber: 40, side: 'head' }] } }))).reason, /referenced line/);
});

test('example attack text in backticks does not zero a real finding', async () => {
  const check = f => skeptic.checkFinderEvidence(f, readFile, new Map());
  for (const payload of ["1' OR '1'='1", '<img src=x onerror=alert(1)>', '../../etc/passwd; cat x', "x'; DROP TABLE users;--"]) {
    assert.deepEqual(await check(finding({ issue: `Input like \`${payload}\` is accepted unchecked` })), { valid: true }, payload);
  }
  // Unrelated code-shaped text that shares no names with the file is ignored too.
  assert.deepEqual(await check(finding({ issue: 'A caller could do `foo(bar, baz) = qux;` here' })), { valid: true });
});

test('a quote that reuses names from the file but is altered is still penalised', async () => {
  const check = f => skeptic.checkFinderEvidence(f, readFile, new Map());
  assert.equal((await check(finding({ issue: 'Line is `const avg = (sum, count) => sum / 0;`' }))).valid, false);
  // Borderline: one shared name among other unknown names is demoted by a fixed amount, not zeroed.
  assert.deepEqual(await check(finding({ issue: 'Line is `compute(zzz, count);`' })), { valid: true, penalty: 0.15 });
  assert.equal(skeptic.scoreFinding({ finding: finding(), verdict: 'upheld', evidencePenalty: 0.15 }).confidence, 0.6);
});

test('a nonexistent cited line still scores 0 even beside an attack-text quote', async () => {
  const bad = finding({ lineNumber: 99, issue: "Payload `1' OR '1'='1` reaches the query" });
  const { findings } = await skeptic.assess({ findings: [bad], ask: async () => ({ verdicts: [] }), readFile, options: {} });
  assert.equal(findings[0].confidenceScore, 0);
  assert.equal(findings[0].skeptic.verdict, 'invalid_evidence');
});

test('at the default floor a weakened HIGH finding is shown; weakened MEDIUM and LOW stay hidden', () => {
  const { minConfidence } = skeptic.resolveOptions({});
  const conf = priority => skeptic.scoreFinding({ finding: finding({ priority }), verdict: 'weakened' }).confidence;
  const scored = ['HIGH', 'MEDIUM', 'LOW'].map(priority => ({ priority, confidenceScore: conf(priority) }));
  const split = skeptic.applyFloor(scored, { hidden: 0 }, { minConfidence, showHidden: true });
  assert.deepEqual(split.visible.map(f => f.priority), ['HIGH']);
  assert.deepEqual(split.hidden.map(f => f.priority), ['MEDIUM', 'LOW']);
});

test('a citation counts only when its quote is inside the named lines', async () => {
  assert.equal(await skeptic.validCitation(cite(), readFile), true);
  assert.equal(await skeptic.validCitation(cite({ quote: 'if (count === 0) return 0' }), readFile), false);
  assert.equal(await skeptic.validCitation(cite({ startLine: 3, endLine: 3 }), readFile), false);
  assert.equal(await skeptic.validCitation(cite({ path: 'other.js' }), readFile), false);
  assert.equal(await skeptic.validCitation(cite({ startLine: 5, endLine: 2 }), readFile), false);
});

test('a refutation without valid cited source is downgraded to weakened', async () => {
  const bad = await skeptic.interpretVerdict({ verdict: 'refuted', counterEvidence: [cite({ quote: 'invented guard' })], reasoning: 'guarded' }, readFile);
  assert.equal(bad.verdict, 'weakened');
  assert.match(bad.downgraded, /no valid citation/);
  const good = await skeptic.interpretVerdict({ verdict: 'refuted', counterEvidence: [cite()], reasoning: 'x' }, readFile);
  assert.equal(good.verdict, 'refuted');
  assert.equal(await skeptic.interpretVerdict({ verdict: 'maybe' }, readFile), null);
});

test('assess scores each verdict and hides findings under the floor, counting them', async () => {
  const findings = [finding(), finding({ lineNumber: 1, issue: 'second' }), finding({ lineNumber: 3, issue: 'third', priority: 'MEDIUM' })];
  const ask = answer([
    { id: 'f1', verdict: 'upheld', counterEvidence: [], reasoning: 'no guard found' },
    { id: 'f2', verdict: 'refuted', counterEvidence: [cite()], reasoning: 'guarded' },
    { id: 'f3', verdict: 'weakened', counterEvidence: [cite()], reasoning: 'narrow' },
  ]);
  const { findings: scored, summary } = await skeptic.assess({ findings, ask, readFile, options: {} });
  assert.deepEqual(scored.map(f => [f.confidenceScore, f.skeptic.verdict]), [[0.75, 'upheld'], [0.11, 'refuted'], [0.33, 'weakened']]);
  assert.deepEqual([summary.upheld, summary.weakened, summary.refuted, summary.calls], [1, 1, 1, 1]);
  const split = skeptic.applyFloor(scored, summary, { minConfidence: 0.4, showHidden: false });
  assert.equal(split.visible.length, 1);
  assert.equal(split.summary.hidden, 2);
  assert.deepEqual(split.hidden, []);
  assert.equal(skeptic.applyFloor(scored, summary, { minConfidence: 0.4, showHidden: true }).hidden.length, 2);
});

test('scanner findings and invalid-evidence findings never reach the model', async () => {
  const prompts = [];
  const findings = [finding({ source: 'SAST' }), finding({ lineNumber: 99 }), finding({ issue: 'real' })];
  const ask = async request => { prompts.push(request.userPrompt); return { verdicts: [{ id: 'f3', verdict: 'upheld', counterEvidence: [], reasoning: 'ok' }] }; };
  const { findings: scored, summary } = await skeptic.assess({ findings, ask, readFile, options: {} });
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /"id": "f1"|"id": "f2"/);
  assert.deepEqual(scored.map(f => [f.confidenceScore, f.skeptic.verdict]), [[1, 'skipped_proven'], [0, 'invalid_evidence'], [0.75, 'upheld']]);
  assert.deepEqual([summary.provenSkipped, summary.invalidEvidence, summary.checked], [1, 1, 1]);
});

test('cost is bounded: batches of four, a call ceiling, most severe findings first', async () => {
  const findings = Array.from({ length: 10 }, (_, i) => finding({ lineNumber: 1, issue: `issue ${i}`, priority: i === 9 ? 'CRITICAL' : 'LOW' }));
  const batches = [];
  const ask = async request => { batches.push([...request.userPrompt.matchAll(/"id": "(f\d+)"/g)].map(m => m[1])); return { verdicts: [] }; };
  const { summary } = await skeptic.assess({ findings, ask, readFile, options: { maxSkepticCalls: 2 } });
  assert.equal(summary.calls, 2);
  assert.equal(batches.length, 2);
  assert.ok(batches.every(b => b.length <= 4));
  assert.equal(batches[0][0], 'f10');
  assert.equal(summary.unchecked, 10);
  assert.equal(summary.status, 'PARTIAL');
});

test('a failing skeptic call keeps every finding visible at the unchecked score', async () => {
  const ask = async () => { throw new Error('provider down'); };
  const result = await skeptic.applyToResult({ result: { findings: [finding()] }, ask, readFile, options: {} });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].skeptic.verdict, 'unchecked');
  assert.equal(result.skeptic.status, 'PARTIAL');
  assert.match(result.skeptic.errors[0], /provider down/);
});

test('unusable verdicts for a finding leave it unchecked, not refuted', async () => {
  const ask = answer([{ id: 'f1', verdict: 'nonsense' }, { id: 'zzz', verdict: 'refuted', counterEvidence: [cite()] }]);
  const { findings: scored } = await skeptic.assess({ findings: [finding()], ask, readFile, options: {} });
  assert.equal(scored[0].skeptic.verdict, 'unchecked');
  assert.equal(scored[0].confidenceScore, 0.68);
});

test('option validation is plain', () => {
  assert.throws(() => skeptic.resolveOptions({ minConfidence: '2' }), /--min-confidence/);
  assert.throws(() => skeptic.resolveOptions({ minConfidence: 'abc' }), /--min-confidence/);
  assert.throws(() => skeptic.resolveOptions({ maxSkepticCalls: '0' }), /--max-skeptic-calls/);
  assert.deepEqual(skeptic.resolveOptions({}), { minConfidence: 0.35, maxCalls: 10, batchSize: 4, showHidden: false });
});

test('the delegation block carries the checklist, rubric and the floor', () => {
  const text = skeptic.delegateInstructions({ minConfidence: 0.6 });
  for (const part of [/SKEPTIC CHECKLIST/, /upheld \| weakened \| refuted/, /Counter-evidence/, /below 0\.6/, /low-confidence findings hidden/, /CRITICAL 0\.85/]) assert.match(text, part);
});

// ---- through the real CLI with a fake provider ----
const reviewFinding = over => finding(over);
function fakeProvider(findings, ask) {
  const calls = [];
  return { calls, analyzeCode: async () => findings, answerPrChat: async request => { calls.push(request); return ask(request); } };
}
async function cli(t, dir, argv, provider) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
    cwd: dir, stdout, stderr, createProvider: () => provider });
  return { code, out: stdout.text(), err: stderr.text() };
}
function repo(t) {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'app.js': SOURCE });
  return dir;
}
const twoFindings = [reviewFinding(), reviewFinding({ lineNumber: 1, issue: 'Name shadowing of avg', priority: 'LOW', agentType: 'STYLE' })];
const verdicts = request => ({ verdicts: [
  { id: 'f1', verdict: 'upheld', counterEvidence: [], reasoning: 'no guard' },
  { id: 'f2', verdict: 'refuted', counterEvidence: [cite()], reasoning: 'intended' }] });

test('review --skeptic hides low-confidence findings, counts them, and --show-hidden lists them', async t => {
  const dir = repo(t);
  const plain = await cli(t, dir, ['review', '--no-investigate', '--skeptic'], fakeProvider(twoFindings, verdicts));
  assert.equal(plain.code, 0);
  assert.match(plain.out, /\[HIGH\] app\.js:2 .*confidence 0\.75 \(skeptic upheld\)/);
  assert.doesNotMatch(plain.out, /Name shadowing/);
  assert.match(plain.out, /1 low-confidence finding hidden \(confidence below 0\.35\); show them with --show-hidden/);
  assert.match(plain.out, /^Skeptic: 2 checked in 1\/10 calls: 1 upheld, 0 weakened, 1 refuted/m);

  const shown = await cli(t, dir, ['review', '--no-investigate', '--skeptic', '--show-hidden'], fakeProvider(twoFindings, verdicts));
  assert.match(shown.out, /Low-confidence findings \(below 0\.35, hidden by default\)/);
  assert.match(shown.out, /Name shadowing/);
  assert.match(shown.out, /Counter-evidence app\.js:1-2: sum \/ count/);
});

test('review --skeptic --json carries confidence, verdict, counter-evidence and the summary', async t => {
  const dir = repo(t);
  const { out } = await cli(t, dir, ['review', '--no-investigate', '--skeptic', '--show-hidden', '--format', 'json'], fakeProvider(twoFindings, verdicts));
  const report = JSON.parse(out);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].confidenceScore, 0.75);
  assert.equal(report.findings[0].skeptic.verdict, 'upheld');
  assert.equal(report.hiddenFindings[0].skeptic.counterEvidence[0].quote, 'sum / count');
  assert.equal(report.skeptic.hidden, 1);
  assert.equal(report.skeptic.minConfidence, 0.35);
  const noFlag = JSON.parse((await cli(t, dir, ['review', '--no-investigate', '--skeptic', '--format', 'json'], fakeProvider(twoFindings, verdicts))).out);
  assert.equal(noFlag.hiddenFindings, undefined);
  assert.equal(noFlag.skeptic.hidden, 1);
});

test('review --skeptic markdown includes the skeptic summary and confidence', async t => {
  const { out } = await cli(t, repo(t), ['review', '--no-investigate', '--skeptic', '--markdown'], fakeProvider(twoFindings, verdicts));
  assert.match(out, /confidence 0\\\.75 \\\(skeptic upheld\\\)/);
  assert.match(out, /Skeptic: 2 checked/);
  assert.match(out, /1 low-confidence finding hidden/);
});

test('--min-confidence moves the floor', async t => {
  const { out } = await cli(t, repo(t), ['review', '--no-investigate', '--skeptic', '--min-confidence', '0.05'], fakeProvider(twoFindings, verdicts));
  assert.match(out, /Name shadowing/);
  assert.doesNotMatch(out, /hidden/);
});

test('without --skeptic nothing changes and the skeptic is never called', async t => {
  const provider = fakeProvider(twoFindings, verdicts);
  const { out } = await cli(t, repo(t), ['review', '--no-investigate'], provider);
  assert.equal(provider.calls.length, 0);
  assert.match(out, /Name shadowing/);
  assert.doesNotMatch(out, /Skeptic|confidence/);
});

test('a provider that cannot run the skeptic hides nothing and says so', async t => {
  const provider = { analyzeCode: async () => twoFindings };
  const { code, out } = await cli(t, repo(t), ['review', '--no-investigate', '--skeptic'], provider);
  assert.equal(code, 0);
  assert.match(out, /Name shadowing/);
  assert.match(out, /Skeptic: not run \(the selected provider cannot run the skeptic pass\)\. Nothing was hidden\./);
});

test('skeptic flags are validated', async t => {
  const dir = repo(t);
  const provider = fakeProvider(twoFindings, verdicts);
  assert.equal((await cli(t, dir, ['review', '--show-hidden'], provider)).code, 2);
  const bad = await cli(t, dir, ['review', '--skeptic', '--min-confidence', '3'], provider);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--min-confidence must be/);
  assert.equal((await cli(t, dir, ['scan', '--skeptic'], provider)).code, 2);
  assert.equal(provider.calls.length, 0);
});

test('delegate review group output ends with the skeptic checklist; the manifest announces it', async t => {
  const dir = repo(t);
  const manifest = JSON.parse((await cli(t, dir, ['delegate', 'review', '--json'], fakeProvider([], verdicts))).out);
  assert.equal(manifest.secondPass.required, true);
  assert.equal(manifest.secondPass.minConfidence, 0.35);
  const group = JSON.parse((await cli(t, dir, ['delegate', 'review', '--group', manifest.groups[0].id, '--json', '--min-confidence', '0.55'], fakeProvider([], verdicts))).out);
  assert.match(group.rules, /SECOND PASS — SKEPTIC CHECKLIST/);
  assert.match(group.rules, /below 0\.55/);
  assert.equal(group.secondPass.minConfidence, 0.55);
});
