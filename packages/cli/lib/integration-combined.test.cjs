'use strict';

// Cross-feature check: staged review + rule checks + dismissals + skeptic + proof + secret protection together.
// The provider is always a fake; no network, key or real model is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const { main } = require('./main.cjs');
const { makeRepo, run, write, sink, tempConfigDir } = require('./fixtures.cjs');

const SECRET = 'AKIAIOSFODNN7EXAMPLE';
const ENV_VALUE = 'fake_env_value_not_real_1234567890';
const CHECKS = `version: 1
checks:
  - id: user-soft-delete
    severity: high
    message: User queries must filter deletedAt null.
    files: ["src/**/*.ts"]
    match:
      kind: require-near
      call: ["prisma.user.findMany"]
      within: where
      require: { property: deletedAt, value: "null" }
`;
const APP = `const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\nconst awsId = "${SECRET}";\n`;

function stagedRepo(t) {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n', '.pullpilot/checks.yml': CHECKS });
  write(dir, { 'app.js': APP, '.env': `API_TOKEN=${ENV_VALUE}\n`, 'src/svc.ts': 'export const f = () => prisma.user.findMany({ where: { id } });\n' });
  run(dir, ['add', 'app.js', '.env', 'src/svc.ts']);
  return dir;
}

const found = (over = {}) => ({ filePath: 'app.js', lineNumber: 2, agentType: 'BUG', priority: 'HIGH', issue: 'Division by zero', suggestion: 'Guard it', ...over });
function fakeProvider() {
  const seen = { diffs: [], prompts: [], json: [] };
  const findings = [found(), found({ lineNumber: 1, agentType: 'STYLE', priority: 'LOW', issue: 'Name shadowing of avg' }),
    found({ lineNumber: 3, priority: 'LOW', issue: 'Export may be wrong' })];
  return { seen,
    analyzeCode: async diff => { seen.diffs.push(diff); return findings; },
    answerPrChat: async request => { seen.prompts.push(`${request.systemPrompt}\n${request.userPrompt}`);
      return { verdicts: [{ id: 'f1', verdict: 'upheld', counterEvidence: [], reasoning: 'no guard' }, { id: 'f2', verdict: 'upheld', counterEvidence: [], reasoning: 'x' },
        { id: 'f3', verdict: 'weakened', counterEvidence: [], reasoning: 'probably fine' }] }; },
    completeJson: async request => { seen.json.push(`${request.systemPrompt}\n${request.userPrompt}`); return { insufficient: true, reason: 'needs a database' }; } };
}

async function cli(t, dir, argv, provider) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
    cwd: dir, stdout, stderr, createProvider: () => provider });
  return { code, out: stdout.text(), err: stderr.text() };
}

const ALL = ['review', '--staged', '--no-investigate', '--yes', '--skeptic', '--prove', '--prove-allow-no-isolation'];

test('staged review combines rule checks, dismissals, skeptic hiding and proof output, and exits by --fail-on', async t => {
  const dir = stagedRepo(t);
  const dismissed = await cli(t, dir, ['findings', 'dismiss', 'app.js:1', '--category', 'STYLE', '--reason', 'intended name'], fakeProvider());
  assert.equal(dismissed.code, 0, dismissed.err);

  const provider = fakeProvider();
  const ok = await cli(t, dir, ALL, provider);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /\[HIGH\] app\.js:2 .*Division by zero|Division by zero/);
  assert.match(ok.out, /rule check user-soft-delete/);              // deterministic rule check ran on the staged file
  assert.doesNotMatch(ok.out, /Name shadowing/);                     // dismissed finding is suppressed
  assert.match(ok.out, /Worth a second look \(\d+\)[\s\S]*Export may be wrong/);  // skeptic demoted the weak finding to the second-look list
  assert.match(ok.out, /^Skeptic: /m);
  assert.match(ok.out, /Proof:/);                                    // proof output is formatted (could not be tested here)
  assert.match(ok.err, /Safety: .*sensitive file/);

  const blocked = await cli(t, dir, [...ALL, '--fail-on', 'high'], fakeProvider());
  assert.equal(blocked.code, 3, 'findings at or above --fail-on exit 3');
  // The local secrets scanner raises a CRITICAL for the staged key, so even the strictest level blocks.
  assert.equal((await cli(t, dir, [...ALL, '--fail-on', 'critical'], fakeProvider())).code, 3);
});

test('secret files and secret-like values never reach any provider call', async t => {
  const dir = stagedRepo(t);
  const provider = fakeProvider();
  await cli(t, dir, ALL, provider);
  const everything = [...provider.seen.diffs, ...provider.seen.prompts, ...provider.seen.json].join('\n');
  assert.ok(provider.seen.diffs.length > 0, 'the provider was called');
  assert.ok(provider.seen.diffs.some(d => /app\.js/.test(d)));
  assert.doesNotMatch(everything, new RegExp(ENV_VALUE));
  assert.doesNotMatch(everything, /API_TOKEN/);
  assert.doesNotMatch(everything, new RegExp(SECRET));
});

test('json and markdown output and delegate review work with --staged and rule checks', async t => {
  const dir = stagedRepo(t);
  const json = await cli(t, dir, [...ALL, '--format', 'json'], fakeProvider());
  assert.equal(json.code, 0, json.err);
  const report = JSON.parse(json.out);
  assert.ok(report.findings.some(f => f.source === 'rule-check' || /user-soft-delete/.test(JSON.stringify(f))));
  assert.ok(report.skeptic && report.proof);
  const md = await cli(t, dir, [...ALL, '--format', 'markdown'], fakeProvider());
  assert.equal(md.code, 0, md.err);
  assert.match(md.out, /# Pull Pilot review/);
  const delegate = await cli(t, dir, ['delegate', 'review', '--staged'], fakeProvider());
  assert.equal(delegate.code, 0, delegate.err);
  assert.doesNotMatch(delegate.out, new RegExp(ENV_VALUE));
});

test('check --staged exits 1 on violations while review without --fail-on never turns findings into an exit code', async t => {
  const dir = stagedRepo(t);
  const check = await cli(t, dir, ['check', '--staged'], fakeProvider());
  assert.equal(check.code, 1);
  assert.match(check.out, /user-soft-delete/);
  const plain = await cli(t, dir, ['review', '--staged', '--no-investigate', '--yes'], fakeProvider());
  assert.equal(plain.code, 0, plain.err);
  assert.equal((await cli(t, dir, ['review', '--staged', '--bogus-flag'], fakeProvider())).code, 2);
});

test('plain scan still works when the ledger flags are not used', async t => {
  const dir = makeRepo(t, { 'a.js': 'module.exports = 1;\n' });
  const scan = await cli(t, dir, ['scan'], fakeProvider());
  assert.equal(scan.code, 0, scan.err);
});
