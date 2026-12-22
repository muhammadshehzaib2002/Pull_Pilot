'use strict';

// Deterministic: no provider, no network. The "agent" is the test itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { main } = require('./main.cjs');
const delegateRun = require('./delegate-finish.cjs');
const { makeRepo, write, sink, tempConfigDir } = require('./fixtures.cjs');

const SOURCE = ['const avg = (sum, count) =>', '  sum / count;', 'module.exports = avg;', ''].join('\n');
const FAKE_AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';

/** Seven changed files, so the plan holds two groups; f1.js is in the first one. */
function repo(t, extra = {}) {
  const initial = { ...extra }, changed = {};
  for (let i = 1; i <= 7; i++) { initial[`f${i}.js`] = 'x\n'; changed[`f${i}.js`] = i === 1 ? SOURCE : `const v${i} = ${i};\nmodule.exports = v${i};\n`; }
  const dir = makeRepo(t, initial);
  write(dir, changed);
  return dir;
}

async function cli(t, dir, argv, stdin = '') {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), REVIEW_LINTERS_ENABLED: 'false' }, cwd: dir, stdout, stderr, stdin: Readable.from([stdin]) });
  return { code, out: stdout.text(), err: stderr.text() };
}

async function plan(t, dir) {
  const manifest = JSON.parse((await cli(t, dir, ['delegate', 'review', '--json'])).out);
  return manifest;
}
const read = (t, dir, id) => cli(t, dir, ['delegate', 'review', '--group', id, '--json']);
const mark = (t, dir, id, ...rest) => cli(t, dir, ['ledger', 'mark', id, ...(rest.length ? rest : ['--reviewed'])]);
const submit = (t, dir, findings) => cli(t, dir, ['delegate', 'submit', '--file', '-', '--json'], JSON.stringify({ findings }));
const finish = (t, dir, ...flags) => cli(t, dir, ['delegate', 'finish', '--json', ...flags]);

const verdict = (over = {}) => ({ verdict: 'upheld', counterEvidence: [], confidence: 0.9, ...over });
const found = (groupId, over = {}) => ({ groupId, file: 'f1.js', line: 2, severity: 'HIGH', category: 'BUG', issue: 'Division by zero when count is 0',
  evidence: ['sum / count'], skeptic: verdict(), ...over });

/** Reads and marks every group, returning the group ids with f1.js first. */
async function reviewAll(t, dir, manifest) {
  const ids = manifest.groups.map(g => g.id);
  for (const id of ids) { assert.equal((await read(t, dir, id)).code, 0); assert.equal((await mark(t, dir, id)).code, 0); }
  return manifest.groups.find(g => g.paths.includes('f1.js')).id;
}

test('the plan tells the agent the finish protocol and lists the finish command', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  assert.equal(manifest.groups.length, 2);
  assert.deepEqual(manifest.finish.command, ['pullpilot', 'delegate', 'finish', '--json']);
  assert.equal(manifest.finish.exitCodes.incomplete, 4);
  assert.match(manifest.finish.protocol.join(' '), /ledger mark[\s\S]*delegate submit[\s\S]*delegate finish/);
  const group = JSON.parse((await read(t, dir, manifest.groups[0].id)).out);
  assert.match(group.rules, /FINISH PROTOCOL/);
  assert.match(group.rules, /exits 0 only when complete/);
});

test('finish refuses with exit 4 while a planned group was never read or marked', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  const [first, second] = manifest.groups.map(g => g.id);
  let result = await finish(t, dir);
  assert.equal(result.code, 4);
  let report = JSON.parse(result.out);
  assert.equal(report.status, 'INCOMPLETE');
  assert.deepEqual(report.groups.unread.sort(), [first, second].sort());
  assert.match(report.missing[0], /never read.*pullpilot delegate review --group g_/);

  await read(t, dir, first); await mark(t, dir, first);
  await read(t, dir, second);                       // read, not marked
  report = JSON.parse((await finish(t, dir)).out);
  assert.deepEqual(report.groups.unmarked, [second]);
  assert.match(report.missing.join('\n'), /ledger mark g_\w+ --reviewed/);
  const text = (await cli(t, dir, ['delegate', 'finish'])).out;
  assert.match(text, /REFUSED/);
});

test('finish refuses when a submitted finding has no skeptic verdict, and says which', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  const stored = await submit(t, dir, [found(first, { skeptic: undefined })]);
  assert.equal(stored.code, 0);
  assert.equal(JSON.parse(stored.out).missingVerdict.length, 1);
  const result = await finish(t, dir);
  assert.equal(result.code, 4);
  const report = JSON.parse(result.out);
  assert.equal(report.missingVerdict.length, 1);
  assert.match(report.missing.join('\n'), /f1\.js:2 .*no skeptic verdict/);
  // Adding the verdict (same finding, so it replaces) completes the run.
  assert.equal(JSON.parse((await submit(t, dir, [found(first)])).out).updated, 1);
  assert.equal((await finish(t, dir)).code, 0);
});

test('a group marked reviewed whose file changed afterwards is stale', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  const first = await reviewAll(t, dir, manifest);
  assert.equal((await finish(t, dir)).code, 0);
  write(dir, { 'f1.js': SOURCE + 'module.exports.extra = 1;\n' });
  const result = await finish(t, dir);
  assert.equal(result.code, 4);
  const report = JSON.parse(result.out);
  assert.equal(report.groups.stale[0].id, first);
  assert.deepEqual(report.groups.stale[0].paths, ['f1.js']);
  assert.match(report.missing.join('\n'), /changed since/);
});

test('a refuted verdict without a quoted counter-evidence line is downgraded to weakened', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  await submit(t, dir, [found(first, { skeptic: verdict({ verdict: 'refuted', counterEvidence: [{ path: 'f1.js', startLine: 1, endLine: 1, quote: 'text that is not in the file' }] }) })]);
  const report = JSON.parse((await finish(t, dir)).out);
  assert.equal(report.findings[0].verdict, 'weakened');
  assert.equal(report.findings[0].confidenceScore, 0.38);          // HIGH 0.75 x weakened 0.5, below the agent's own 0.9
  // A real quote keeps the refutation, and it is low confidence, so it is listed rather than counted.
  await submit(t, dir, [found(first, { skeptic: verdict({ verdict: 'refuted', counterEvidence: [{ path: 'f1.js', startLine: 1, endLine: 2, quote: 'sum / count' }] }) })]);
  const kept = JSON.parse((await finish(t, dir)).out);
  assert.equal(kept.findings.length, 0);
  assert.equal(kept.secondLook[0].verdict, 'refuted');
  assert.equal(kept.secondLook[0].counterEvidence[0].quote, 'sum / count');
});

test('low-confidence findings are listed separately, never silently dropped', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  await submit(t, dir, [found(first), found(first, { line: 3, severity: 'LOW', issue: 'Export might be wrong', evidence: [], skeptic: verdict({ verdict: 'weakened', reasoning: 'probably fine' }) })]);
  const result = await finish(t, dir);
  const report = JSON.parse(result.out);
  assert.equal(result.code, 0);
  assert.equal(report.findings.length, 1);
  assert.equal(report.secondLook.length, 1);
  assert.deepEqual(report.hiddenLowConfidence, report.secondLook);
  assert.equal(report.minConfidence, 0.35);
  const text = (await cli(t, dir, ['delegate', 'finish'])).out;
  assert.match(text, /Worth a second look \(1\).*below the 0\.35.*f1\.js:3/s);
  assert.match(text, /1 of 2 groups reviewed|2 of 2 groups reviewed/);
  assert.equal(JSON.parse((await finish(t, dir, '--min-confidence', '0.2')).out).findings.length, 2);
});

test('dismissed findings are suppressed and counted', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  assert.equal((await cli(t, dir, ['findings', 'dismiss', 'f1.js:2', '--category', 'BUG', '--reason', 'guarded by the caller'])).code, 0);
  await submit(t, dir, [found(first)]);
  const result = await finish(t, dir);
  const report = JSON.parse(result.out);
  assert.equal(result.code, 0);
  assert.equal(report.findings.length, 0);
  assert.equal(report.suppressed.count, 1);
  assert.equal(report.suppressed.items[0].reason, 'guarded by the caller');
});

test('a secret in a finding is redacted before it is stored, and the evidence check still used the raw text', async t => {
  const dir = repo(t);
  write(dir, { 'f1.js': SOURCE + `const awsId = "${FAKE_AWS}";\n` });
  const manifest = await plan(t, dir);
  const first = await reviewAll(t, dir, manifest);
  const stored = JSON.parse((await submit(t, dir, [found(first, { line: 4, issue: `Hardcoded id ${FAKE_AWS} in source`, evidence: [`const awsId = "${FAKE_AWS}";`] })])).out);
  assert.ok(stored.redactions >= 2);
  assert.deepEqual(stored.invalidEvidence, []);
  const ledgerText = fs.readFileSync(path.join(dir, '.pullpilot', 'ledger.json'), 'utf8');
  assert.ok(!ledgerText.includes(FAKE_AWS), 'the secret must not be stored');
  assert.match(ledgerText, /\[REDACTED\]/);
  assert.ok(!(await finish(t, dir)).out.includes(FAKE_AWS));
});

test('resubmitting the same finding is idempotent', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  const one = JSON.parse((await submit(t, dir, [found(first)])).out);
  assert.deepEqual([one.added, one.updated, one.unchanged], [1, 0, 0]);
  const two = JSON.parse((await submit(t, dir, [found(first)])).out);
  assert.deepEqual([two.added, two.updated, two.unchanged], [0, 0, 1]);
  assert.equal(JSON.parse((await finish(t, dir)).out).findings.length, 1);
});

test('happy path: everything marked and verified exits 0 with an honest summary; --fail-on exits 3', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  await submit(t, dir, [found(first)]);
  const done = await cli(t, dir, ['delegate', 'finish']);
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /2 of 2 groups reviewed, 1 finding, all verified\./);
  assert.match(done.out, /\[HIGH\] f1\.js:2 .*skeptic upheld/);
  assert.match(done.out, /does not prove the review was careful/);
  assert.equal((await finish(t, dir, '--fail-on', 'critical')).code, 0);
  const blocked = await finish(t, dir, '--fail-on', 'high');
  assert.equal(blocked.code, 3);
  assert.equal(JSON.parse(blocked.out).failing, 1);
  assert.equal((await finish(t, dir, '--fail-on', 'banana')).code, 2);
});

test('--allow-incomplete prints a loud banner and still exits non-zero', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  await read(t, dir, manifest.groups[0].id); await mark(t, dir, manifest.groups[0].id);
  const result = await cli(t, dir, ['delegate', 'finish', '--allow-incomplete']);
  assert.equal(result.code, 4);
  assert.match(result.out, /^\*\*\* INCOMPLETE REVIEW/);
  assert.match(result.out, /never read/);
  const json = await finish(t, dir, '--allow-incomplete');
  assert.equal(json.code, 4);
  assert.equal(JSON.parse(json.out).status, 'INCOMPLETE');
});

test('skipped and failed groups with a reason count as accounted for, and are reported as not reviewed', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  const [first, second] = manifest.groups.map(g => g.id);
  await read(t, dir, first); await mark(t, dir, first);
  await read(t, dir, second);
  assert.equal((await mark(t, dir, second, '--skipped', 'generated fixtures')).code, 0);
  const done = await cli(t, dir, ['delegate', 'finish']);
  assert.equal(done.code, 0);
  assert.match(done.out, /1 of 2 groups reviewed \(1 skipped, 0 failed, with reasons\)/);
  assert.match(done.out, /Not reviewed: group g_\w+ was skipped: generated fixtures/);
});

test('malformed or unsafe submissions are a usage error (exit 2) and store nothing', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  const bad = async (body, pattern) => {
    const result = await cli(t, dir, ['delegate', 'submit', '--file', '-'], body);
    assert.equal(result.code, 2, result.out + result.err);
    assert.match(result.err, pattern);
  };
  await bad('{not json', /not valid JSON/);
  await bad('{"foo":[]}', /JSON array/);
  await bad(JSON.stringify([found(first, { extra: 1 })]), /unknown field extra/);
  await bad(JSON.stringify([found('g_nothere0000')]), /not a group of the current plan/);
  await bad(JSON.stringify([found(first, { severity: 'SEVERE' }), found(first, { file: '../etc/passwd', line: 0 })]), /finding 1: severity[\s\S]*finding 2: file/);
  await bad(JSON.stringify([found(first, { skeptic: verdict({ confidence: 2 }) })]), /confidence must be a number from 0 to 1/);
  await bad(JSON.stringify([found(first, { issue: 'x'.repeat(2500) })]), /issue is required/);
  assert.equal((await cli(t, dir, ['delegate', 'submit'])).code, 2);
  assert.equal((await cli(t, dir, ['delegate', 'submit', '--file', 'nope.json'])).code, 2);
  assert.equal(JSON.parse((await finish(t, dir)).out).findings.length, 0, 'nothing was stored');
  assert.equal((await cli(t, dir, ['review', '--file', 'x'])).code, 2);
  assert.equal((await cli(t, dir, ['delegate', 'review', '--allow-incomplete'])).code, 2);
});

test('submit and finish say plainly when there is no plan yet', async t => {
  const dir = repo(t);
  const result = await cli(t, dir, ['delegate', 'finish']);
  assert.equal(result.code, 2);
  assert.match(result.err, /No delegate plan is recorded/);
  assert.equal((await cli(t, dir, ['delegate', 'submit', '--file', '-'], '[]')).code, 2);
});

test('evidence rules are the skeptic rules: attack payloads are ignored, altered quotes and missing lines are invalid', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  const result = JSON.parse((await submit(t, dir, [
    found(first, { line: 1, issue: 'Name `avg` is injectable', evidence: ["' OR '1'='1"] }),
    found(first, { line: 2, issue: 'Altered quote', evidence: ['sum / count + 1 === total'] }),
    found(first, { line: 99, issue: 'Line that does not exist' }),
  ])).out);
  assert.equal(result.invalidEvidence.length, 2);
  assert.deepEqual(result.invalidEvidence.map(i => i.line).sort((a, b) => a - b), [2, 99]);
  const report = JSON.parse((await finish(t, dir)).out);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].lineNumber, 1);
  assert.equal(report.secondLook.length, 0);
  assert.equal(report.droppedUnsupported.length, 2);
  assert.ok(report.droppedUnsupported.every(f => f.reason));
});

test('rule-check findings are included and count towards --fail-on', async t => {
  const dir = repo(t, { '.pullpilot/checks.yml': `version: 1\nchecks:\n  - id: no-v7\n    severity: high\n    message: v7 is banned.\n    files: ["f7.js"]\n    match:\n      kind: forbid\n      pattern: "const v7"\n` });
  const first = await reviewAll(t, dir, await plan(t, dir));
  assert.ok(first);
  const done = await finish(t, dir, '--fail-on', 'high');
  const report = JSON.parse(done.out);
  assert.equal(report.ruleChecks.count, 1);
  assert.equal(done.code, 3);
  assert.equal((await finish(t, dir, '--fail-on', 'high', '--no-checks')).code, 0);
});

test('a run that never calls submit or finish is unchanged: ledger mark and status still work', async t => {
  const dir = repo(t);
  const manifest = await plan(t, dir);
  const id = manifest.groups[0].id;
  await read(t, dir, id);
  assert.equal((await mark(t, dir, id)).code, 0);
  const status = JSON.parse((await cli(t, dir, ['ledger', 'status', '--json'])).out);
  assert.equal(status.reviewed, 0, 'delegate diff hashes never mark scan files as reviewed');
  assert.ok(delegateRun.LIMITS.maxInputBytes > 0);
});

test('--fail-on counts the main list only; --fail-on-second-look adds doubtful findings; --hide-second-look hides them', async t => {
  const dir = repo(t);
  const first = await reviewAll(t, dir, await plan(t, dir));
  await submit(t, dir, [found(first, { line: 3, severity: 'HIGH', issue: 'Export might be wrong', evidence: [], skeptic: verdict({ verdict: 'weakened', reasoning: 'probably fine', confidence: 0.3 }) })]);
  const plain = await finish(t, dir, '--fail-on', 'high');
  assert.equal(plain.code, 0);
  const report = JSON.parse(plain.out);
  assert.equal(report.findings.length, 0);
  assert.equal(report.secondLook.length, 1);
  assert.equal((await finish(t, dir, '--fail-on', 'high', '--fail-on-second-look')).code, 3);
  const hidden = JSON.parse((await finish(t, dir, '--hide-second-look')).out);
  assert.equal(hidden.secondLook.length, 0);
  assert.equal(hidden.secondLookHidden, 1);
  assert.equal((await finish(t, dir, '--hide-second-look', '--fail-on-second-look')).code, 2);
});
