'use strict';

// Cross-feature check: staged review + rule checks + dismissals + skeptic + proof + secret protection together.
// The provider is always a fake; no network, key or real model is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { main } = require('./main.cjs');
const pc = require('./prove-container.cjs');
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

// ---- Combined build: second-look + delegate finish + container sandbox ----

const PLAIN = 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n';
function plainRepo(t) {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'app.js': PLAIN });
  run(dir, ['add', 'app.js']);
  return dir;
}

test('staged skeptic review: a doubtful finding lands in secondLook and does not trigger --fail-on', async t => {
  const dir = plainRepo(t);
  const doubtful = () => {
    const provider = fakeProvider();
    provider.analyzeCode = async () => [found({ lineNumber: 3, priority: 'LOW', issue: 'Export may be wrong' })];
    provider.answerPrChat = async () => ({ verdicts: [{ id: 'f1', verdict: 'weakened', counterEvidence: [], reasoning: 'probably fine' }] });
    return provider;
  };
  const base = ['review', '--staged', '--no-investigate', '--yes', '--skeptic', '--format', 'json'];
  const ok = await cli(t, dir, [...base, '--fail-on', 'low'], doubtful());
  assert.equal(ok.code, 0, ok.err);
  const report = JSON.parse(ok.out);
  assert.equal(report.findings.length, 0);
  assert.equal(report.secondLook.length, 1);
  assert.equal(report.secondLook[0].issue, 'Export may be wrong');
  assert.equal((await cli(t, dir, [...base, '--fail-on', 'low', '--fail-on-second-look'], doubtful())).code, 3);
  const text = await cli(t, dir, ['review', '--staged', '--no-investigate', '--yes', '--skeptic', '--hide-second-look'], doubtful());
  assert.doesNotMatch(text.out, /Export may be wrong/);
  assert.match(text.out, /worth a second look not shown/);
});

async function delegateCli(t, dir, argv, stdin = '') {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), REVIEW_LINTERS_ENABLED: 'false' }, cwd: dir, stdout, stderr, stdin: Readable.from([stdin]) });
  return { code, out: stdout.text(), err: stderr.text() };
}

test('delegate submit + finish: refused until every group is marked, then completes with second-look findings listed', async t => {
  const dir = plainRepo(t);
  const manifest = JSON.parse((await delegateCli(t, dir, ['delegate', 'review', '--staged', '--json'])).out);
  const group = manifest.groups[0].id;
  assert.equal(manifest.finish.exitCodes.incomplete, 4);
  const doubtful = { groupId: group, file: 'app.js', line: 3, severity: 'HIGH', category: 'BUG', issue: 'Export may be wrong', evidence: [],
    skeptic: { verdict: 'weakened', reasoning: 'probably fine', counterEvidence: [], confidence: 0.3 } };
  const submit = await delegateCli(t, dir, ['delegate', 'submit', '--file', '-', '--json'], JSON.stringify({ findings: [doubtful] }));
  assert.equal(submit.code, 0, submit.err);
  // Refusal path: the group was never read or marked.
  const refused = await delegateCli(t, dir, ['delegate', 'finish', '--json']);
  assert.equal(refused.code, 4);
  assert.equal(JSON.parse(refused.out).complete, false);
  // Happy path.
  assert.equal((await delegateCli(t, dir, ['delegate', 'review', '--staged', '--group', group, '--json'])).code, 0);
  assert.equal((await delegateCli(t, dir, ['ledger', 'mark', group, '--reviewed'])).code, 0);
  const done = await delegateCli(t, dir, ['delegate', 'finish', '--fail-on', 'high', '--json']);
  assert.equal(done.code, 0, done.out + done.err);
  const report = JSON.parse(done.out);
  assert.equal(report.complete, true);
  assert.equal(report.findings.length, 0);
  assert.equal(report.secondLook.length, 1);
  assert.equal((await delegateCli(t, dir, ['delegate', 'finish', '--fail-on', 'high', '--fail-on-second-look', '--json'])).code, 3);
  assert.match((await delegateCli(t, dir, ['delegate', 'finish'])).out, /Worth a second look \(1\)/);
});

function fakeDockerEnv(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-combined-docker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'log.jsonl');
  fs.writeFileSync(path.join(dir, 'docker'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.DOCKER_FAKE_LOG, JSON.stringify(args) + '\\n');
const present = (process.env.DOCKER_FAKE_IMAGES || '').split(',');
if (args[0] === 'info') { if (process.env.DOCKER_FAKE_DOWN) { console.error('Cannot connect to the Docker daemon'); process.exit(1); } console.log('27.0.1'); process.exit(0); }
if (args[0] === 'image') process.exit(present.includes(args[2]) ? 0 : 1);
if (args[0] === 'run') { console.log('AssertionError: expected Infinity to equal 0'); process.exit(1); }
process.exit(0);
`, { mode: 0o755 });
  return { log, env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, DOCKER_FAKE_LOG: log, DOCKER_FAKE_IMAGES: Object.values(pc.IMAGES).join(','), ...extra } };
}
const dockerCalls = log => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);

async function proveCli(t, dir, argv, dockerEnv) {
  const provider = fakeProvider();
  provider.completeJson = async () => ({ content: "const assert = require('node:assert'); assert.strictEqual(1, 2);\n", notes: 'division by zero' });
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false', ...dockerEnv },
    cwd: dir, stdout, stderr, createProvider: () => provider });
  return { code, out: stdout.text(), err: stderr.text() };
}

test('--prove --prove-sandbox container uses the (fake) docker; auto falls back to process with a warning; proof lines sit beside second-look', async t => {
  const dir = stagedRepo(t);
  const args = ['review', '--staged', '--no-investigate', '--yes', '--skeptic', '--prove', '--format', 'json'];
  const up = fakeDockerEnv(t);
  const viaDocker = await proveCli(t, dir, [...args, '--prove-sandbox', 'container'], up.env);
  assert.equal(viaDocker.code, 0, viaDocker.err);
  const report = JSON.parse(viaDocker.out);
  assert.ok(dockerCalls(up.log).some(c => c[0] === 'run'), 'docker run was used');
  assert.ok(report.findings.some(f => f.proof && f.proof.sandbox === 'container'), 'a finding was proven in the container sandbox');
  assert.ok(Array.isArray(report.secondLook) && report.secondLook.length >= 1);
  assert.ok(report.secondLook.every(f => !f.proof), 'second-look findings are not run through --prove');
  const text = await proveCli(t, dir, [...args.slice(0, -2), '--prove-sandbox', 'container'], fakeDockerEnv(t).env);
  assert.match(text.out, /\[sandbox: container\]/);
  assert.match(text.out, /Worth a second look \(\d+\)/);

  const down = fakeDockerEnv(t, { DOCKER_FAKE_DOWN: '1' });
  const fallback = await proveCli(t, dir, [...args, '--prove-sandbox', 'auto', '--prove-allow-no-isolation'], down.env);
  assert.equal(fallback.code, 0, fallback.err);
  assert.match(fallback.err, /docker/i);
  assert.ok(!dockerCalls(down.log).some(c => c[0] === 'run'), 'no container was started');
  assert.ok(JSON.parse(fallback.out).findings.every(f => !f.proof || f.proof.sandbox !== 'container'));
  const strict = await proveCli(t, dir, [...args, '--prove-sandbox', 'container'], down.env);
  assert.ok(!dockerCalls(down.log).some(c => c[0] === 'run'));
  assert.ok(JSON.parse(strict.out).findings.every(f => !f.proof || f.proof.verdict === 'UNVERIFIABLE'));
});
