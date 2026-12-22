'use strict';

// Commit-time mode: --staged, --fail-on, hook install, secret protection and consent.
// The AI provider is always a fake; no network or real key is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { main } = require('./main.cjs');
const git = require('./git.cjs');
const safety = require('./safety.cjs');
const hook = require('./hook.cjs');
const config = require('./config.cjs');
const { makeRepo, run, write, sink, tempConfigDir } = require('./fixtures.cjs');

const finding = (over = {}) => ({ filePath: 'app.js', lineNumber: 2, agentType: 'BUG', priority: 'HIGH', issue: 'Division by zero', suggestion: 'Guard it', ...over });
function fakeProvider(answer = () => [finding()]) {
  const calls = [];
  return { calls, analyzeCode: async (diff) => { calls.push({ diff }); return answer(diff); } };
}

async function cli(t, dir, argv, provider = fakeProvider(), { env = {}, configDir = tempConfigDir(t), stdin } = {}) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, {
    env: { PULLPILOT_CONFIG_DIR: configDir, PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false', ...env },
    cwd: dir, stdout, stderr, stdin, createProvider: () => provider,
  });
  return { code, out: stdout.text(), err: stderr.text(), provider, configDir };
}

const review = (...extra) => ['review', '--no-investigate', ...extra];
const CODE = 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n';

function stagedRepo(t) {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n', 'other.js': 'x\n' });
  write(dir, { 'app.js': CODE });
  run(dir, ['add', 'app.js']);
  write(dir, { 'other.js': 'unstaged edit\n', 'untracked.js': 'new file\n' });
  return dir;
}

test('--staged reads only the index, never unstaged edits or untracked files', t => {
  const dir = stagedRepo(t);
  const staged = git.collectDiff(dir, { staged: true });
  assert.equal(staged.mode, 'staged');
  assert.match(staged.diff, /app\.js/);
  assert.doesNotMatch(staged.diff, /other\.js|untracked\.js/);
  assert.match(git.collectDiff(dir, {}).diff, /untracked\.js/);
  assert.throws(() => git.collectDiff(dir, { staged: true, commit: 'HEAD' }), /--staged cannot be combined/);
});

test('--staged works before the first commit', t => {
  const dir = makeRepo(t, {});
  write(dir, { 'a.js': 'one\n' });
  run(dir, ['add', 'a.js']);
  assert.match(git.collectDiff(dir, { staged: true }).diff, /a\.js/);
});

test('review --staged sends only staged code to the provider and says so', async t => {
  const dir = stagedRepo(t);
  const { code, out, provider } = await cli(t, dir, review('--staged', '--yes'));
  assert.equal(code, 0);
  assert.match(out, /staged changes/);
  assert.equal(provider.calls.length, 1);
  assert.match(provider.calls[0].diff, /app\.js/);
  assert.doesNotMatch(provider.calls[0].diff, /unstaged edit|untracked\.js/);
});

test('--staged cannot be mixed with other targets or used by scan', async t => {
  const dir = stagedRepo(t);
  assert.equal((await cli(t, dir, review('--staged', '--commit', 'HEAD'))).code, 1);
  assert.equal((await cli(t, dir, review('--staged', '--investigate'))).code, 2);
  const scan = await cli(t, dir, ['scan', '--staged']);
  assert.equal(scan.code, 2);
  assert.match(scan.err, /--staged applies only/);
});

test('--fail-on exits 3 at or above the severity, 0 below it, and rejects bad values', async t => {
  const dir = stagedRepo(t);
  const high = await cli(t, dir, review('--staged', '--yes', '--fail-on', 'high'));
  assert.equal(high.code, hook.EXIT_FINDINGS);
  assert.match(high.err, /1 finding at or above high/);
  assert.equal((await cli(t, dir, review('--staged', '--yes', '--fail-on', 'critical'))).code, 0);
  assert.equal((await cli(t, dir, review('--staged', '--yes'))).code, 0);
  const bad = await cli(t, dir, review('--fail-on', 'severe'));
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--fail-on must be one of/);
  assert.equal((await cli(t, dir, ['rules', 'discover', '--fail-on', 'high'])).code, 2);
});

test('deterministic security checks also trip --fail-on without the AI finding anything', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'keys.js': 'const awsKey = "AKIA' + 'IOSFODNN7EXAMPLE";\n' });
  run(dir, ['add', 'keys.js']);
  const { code } = await cli(t, dir, review('--staged', '--yes', '--fail-on', 'high'), fakeProvider(() => []));
  assert.equal(code, hook.EXIT_FINDINGS);
});

test('secret files are skipped for every target with a visible line, and secret values are redacted for the provider', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  const aws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  write(dir, { 'app.js': CODE + `const awsKey = "${aws}";\n`, '.env': 'DB_PASSWORD=hunter2hunter2\n', 'certs/site.pem': 'pem body\n', 'id_rsa': 'private\n' });
  const { code, err, provider } = await cli(t, dir, review('--yes'));
  assert.equal(code, 0);
  assert.match(err, /Safety: 3 sensitive files skipped \(.*\.env.*\)/);
  assert.match(err, /redacted before sending/);
  const sent = provider.calls.map(c => c.diff).join('\n');
  assert.doesNotMatch(sent, /hunter2|pem body|private|IOSFODNN7/);
  assert.match(sent, /\[REDACTED\]/);
  assert.match(sent, /app\.js/);
});

test('safety.redact masks keys, tokens and private-key blocks but keeps line numbers', () => {
  const key = '-----BEGIN RSA PRIVATE ' + 'KEY-----';
  const input = ['+const a = 1;', `+${key}`, '+MIIEabcdefg', '+-----END RSA PRIVATE ' + 'KEY-----', '+password = "correct-horse-battery"', '+token: ghp_' + 'a'.repeat(36), '+const b = 2;'].join('\n');
  const out = safety.redact(input);
  assert.equal(out.diff.split('\n').length, input.split('\n').length);
  assert.doesNotMatch(out.diff, /MIIEabcdefg|correct-horse|ghp_a/);
  assert.match(out.diff, /\+const a = 1;/);
  assert.match(out.diff, /\+const b = 2;/);
  assert.ok(out.redactions >= 3);
  assert.equal(safety.redact('+plain code only').redactions, 0);
});

test('safety.isSensitivePath covers env, key and credential files but not look-alikes', () => {
  for (const name of ['.env', '.env.production', 'a/b/server.pem', 'id_rsa', 'id_rsa.pub', 'x.p12', 'creds/credentials.json', 'tls/private.key', '.npmrc']) assert.ok(safety.isSensitivePath(name), name);
  for (const name of ['src/environment.js', 'docs/keyboard.md', 'monkey.js', 'app.js']) assert.ok(!safety.isSensitivePath(name), name);
});

test('first provider review in a non-interactive run shows the notice once and still runs', async t => {
  const dir = stagedRepo(t);
  const first = await cli(t, dir, review('--staged'));
  assert.equal(first.code, 0);
  assert.match(first.err, /sends your changed code .* to CLAUDE's hosted API/);
  assert.equal(first.provider.calls.length, 1);
  const second = await cli(t, dir, review('--staged'), fakeProvider(), { configDir: first.configDir });
  assert.doesNotMatch(second.err, /sends your changed code/);
  assert.equal(config.readConfig({ PULLPILOT_CONFIG_DIR: first.configDir }).consent.CLAUDE, 'noticed');
});

test('--yes records consent and an interactive "n" sends nothing', async t => {
  const dir = stagedRepo(t);
  const yes = await cli(t, dir, review('--staged', '--yes'));
  assert.equal(config.readConfig({ PULLPILOT_CONFIG_DIR: yes.configDir }).consent.CLAUDE, true);
  const { Readable } = require('node:stream');
  const stdin = Object.assign(Readable.from(['n\n']), { isTTY: true });
  const stderr = sink(); stderr.isTTY = true;
  const provider = fakeProvider();
  const code = await main(review('--staged'), { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
    cwd: dir, stdout: sink(), stderr, stdin, createProvider: () => provider });
  assert.equal(code, 1);
  assert.equal(provider.calls.length, 0);
});

test('--fail-open without recorded consent skips the AI call and does not block', async t => {
  const dir = stagedRepo(t);
  const { code, err, provider } = await cli(t, dir, review('--staged', '--fast', '--fail-open', '--fail-on', 'low'));
  assert.equal(code, 0);
  assert.equal(provider.calls.length, 0);
  assert.match(err, /^pullpilot: review skipped \(no permission recorded .*\); commit not blocked\.$/m);
});

test('--fail-open fails open on provider errors, a missing key and an unusable repository', async t => {
  const dir = stagedRepo(t);
  const broken = fakeProvider(() => { throw new Error('provider exploded'); });
  const failed = await cli(t, dir, review('--staged', '--fast', '--fail-open', '--yes', '--fail-on', 'low'), broken);
  assert.equal(failed.code, 0);
  assert.match(failed.err, /review incomplete .*commit not blocked/);
  const noKey = sink();
  const code = await main(review('--staged', '--fail-open'), { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE' }, cwd: dir, stdout: sink(), stderr: noKey });
  assert.equal(code, 0);
  assert.match(noKey.text(), /review skipped \(No API key for CLAUDE.*commit not blocked/);
  const notRepo = sink();
  assert.equal(await main(review('--staged', '--fail-open'), { env: {}, cwd: os.tmpdir(), stdout: sink(), stderr: notRepo }), 0);
  assert.match(notRepo.text(), /review skipped/);
});

test('--fail-open still blocks on real findings, and without it errors keep exit 1', async t => {
  const dir = stagedRepo(t);
  const { code } = await cli(t, dir, review('--staged', '--fast', '--fail-open', '--yes', '--fail-on', 'high'));
  assert.equal(code, hook.EXIT_FINDINGS);
  const broken = await cli(t, dir, review('--staged', '--yes'), fakeProvider(() => { throw new Error('boom'); }));
  assert.equal(broken.code, 1);
});

test('--fast and --timeout-seconds set a short timeout, and the two timeout flags conflict', async t => {
  const dir = stagedRepo(t);
  const seen = [];
  const provider = { analyzeCode: async (diff, rules, ctx, options) => { seen.push(options.signal); return []; } };
  await cli(t, dir, review('--staged', '--yes', '--fast'), provider);
  assert.ok(seen[0] instanceof AbortSignal);
  const both = await cli(t, dir, review('--timeout', '2', '--timeout-seconds', '30'));
  assert.equal(both.code, 2);
  assert.equal((await cli(t, dir, review('--timeout-seconds', '0'))).code, 2);
  const slow = { analyzeCode: (diff, rules, ctx, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) };
  const started = Date.now();
  const timedOut = await cli(t, dir, review('--staged', '--yes', '--fail-open', '--timeout-seconds', '1'), slow);
  assert.equal(timedOut.code, 0);
  assert.ok(Date.now() - started < 15000);
  assert.match(timedOut.err, /commit not blocked/);
});

test('delegate review honours --staged and prints the staged target', async t => {
  const dir = stagedRepo(t);
  const { code, out } = await cli(t, dir, ['delegate', 'review', '--staged', '--json']);
  assert.equal(code, 0);
  const text = JSON.stringify(JSON.parse(out));
  assert.match(text, /app\.js/);
  assert.doesNotMatch(text, /untracked\.js|other\.js/);
  assert.match(text, /--staged/);
});

// ---- hook install ----
const env = {};
const hookFile = dir => path.join(dir, '.git', 'hooks', 'pre-commit');

test('hook install writes an executable pre-commit hook, status sees it and uninstall removes it', async t => {
  const dir = makeRepo(t);
  const installed = await cli(t, dir, ['hook', 'install', '--fail-on', 'critical', '--timeout-seconds', '30']);
  assert.equal(installed.code, 0);
  assert.match(installed.out, /Installed pre-commit hook/);
  assert.match(installed.out, /No provider is set|will skip reviews until you allow it|Recorded permission/);
  const body = fs.readFileSync(hookFile(dir), 'utf8');
  assert.match(body, /review --staged --fast --fail-open --fail-on critical --timeout-seconds 30/);
  assert.ok(fs.statSync(hookFile(dir)).mode & 0o100);
  assert.match((await cli(t, dir, ['hook', 'status'])).out, /^Installed at /);
  assert.match((await cli(t, dir, ['hook', 'uninstall'])).out, /Removed/);
  assert.ok(!fs.existsSync(hookFile(dir)));
  assert.match((await cli(t, dir, ['hook', 'status'])).out, /Not installed/);
  assert.match((await cli(t, dir, ['hook', 'uninstall'])).out, /No pre-commit hook/);
});

test('hook install --yes records consent for the provider; a rerun updates in place', async t => {
  const dir = makeRepo(t);
  const first = await cli(t, dir, ['hook', 'install', '--yes']);
  assert.match(first.out, /Recorded permission to send staged code/);
  assert.equal(config.readConfig({ PULLPILOT_CONFIG_DIR: first.configDir }).consent.CLAUDE, true);
  assert.equal(hook.install({ root: dir, env, cliPath: '/x' }).status, 'UPDATED');
});

test('hook install never overwrites a foreign hook without --force, then backs it up and uninstall restores it', async t => {
  const dir = makeRepo(t);
  fs.mkdirSync(path.dirname(hookFile(dir)), { recursive: true });
  fs.writeFileSync(hookFile(dir), '#!/bin/sh\necho mine\n', { mode: 0o755 });
  const refused = await cli(t, dir, ['hook', 'install']);
  assert.equal(refused.code, 1);
  assert.match(refused.out, /not written by Pull Pilot/);
  assert.equal(fs.readFileSync(hookFile(dir), 'utf8'), '#!/bin/sh\necho mine\n');
  assert.match((await cli(t, dir, ['hook', 'status'])).out, /not written by Pull Pilot/);
  assert.match((await cli(t, dir, ['hook', 'uninstall'])).out, /left untouched/);
  const forced = await cli(t, dir, ['hook', 'install', '--force']);
  assert.equal(forced.code, 0);
  assert.match(forced.out, /previous hook kept at .*pre-commit\.pullpilot-backup/);
  assert.equal(fs.readFileSync(hookFile(dir) + '.pullpilot-backup', 'utf8'), '#!/bin/sh\necho mine\n');
  assert.match((await cli(t, dir, ['hook', 'uninstall'])).out, /restored/);
  assert.equal(fs.readFileSync(hookFile(dir), 'utf8'), '#!/bin/sh\necho mine\n');
});

test('hook install --dry-run changes nothing', async t => {
  const dir = makeRepo(t);
  const result = await cli(t, dir, ['hook', 'install', '--dry-run']);
  assert.match(result.out, /Would install/);
  assert.ok(!fs.existsSync(hookFile(dir)));
});

test('hook install follows core.hooksPath and works from a linked worktree', async t => {
  const dir = makeRepo(t);
  run(dir, ['config', 'core.hooksPath', '.githooks']);
  assert.equal((await cli(t, dir, ['hook', 'install'])).code, 0);
  assert.ok(fs.existsSync(path.join(dir, '.githooks', 'pre-commit')));
  assert.ok(!fs.existsSync(hookFile(dir)));
  const other = makeRepo(t);
  const tree = path.join(os.tmpdir(), `pp-worktree-${process.pid}-${Date.now()}`);
  run(other, ['worktree', 'add', '-q', tree, '-b', 'side']);
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  assert.equal((await cli(t, fs.realpathSync(tree), ['hook', 'install'])).code, 0);
  assert.ok(fs.existsSync(path.join(other, '.git', 'hooks', 'pre-commit')));
});

test('husky and lefthook repositories get instructions and are never edited', async t => {
  const husky = makeRepo(t);
  write(husky, { '.husky/pre-commit': 'npm test\n' });
  run(husky, ['config', 'core.hooksPath', '.husky/_']);
  const h = await cli(t, husky, ['hook', 'install']);
  assert.equal(h.code, 0);
  assert.match(h.out, /Husky manages .*\.husky\/pre-commit/s);
  assert.equal(fs.readFileSync(path.join(husky, '.husky/pre-commit'), 'utf8'), 'npm test\n');
  assert.ok(!fs.existsSync(path.join(husky, '.husky/_/pre-commit')));
  assert.match((await cli(t, husky, ['hook', 'status'])).out, /husky manages hooks/);
  const lefthook = makeRepo(t, { 'lefthook.yml': 'pre-commit:\n  commands: {}\n' });
  const l = await cli(t, lefthook, ['hook', 'install']);
  assert.match(l.out, /Lefthook manages .*pullpilot:\n\s+run: pullpilot review --staged/s);
  assert.equal(fs.readFileSync(path.join(lefthook, 'lefthook.yml'), 'utf8'), 'pre-commit:\n  commands: {}\n');
  assert.ok(!fs.existsSync(hookFile(lefthook)));
});

test('hook install and uninstall are no-ops in CI', async t => {
  const dir = makeRepo(t);
  const result = await cli(t, dir, ['hook', 'install'], fakeProvider(), { env: { CI: 'true' } });
  assert.equal(result.code, 0);
  assert.match(result.out, /CI detected/);
  assert.ok(!fs.existsSync(hookFile(dir)));
  assert.match((await cli(t, dir, ['hook', 'uninstall'], fakeProvider(), { env: { CI: 'true' } })).out, /CI detected/);
});

test('hook flags are validated', async t => {
  const dir = makeRepo(t);
  assert.equal((await cli(t, dir, ['hook'])).code, 2);
  assert.equal((await cli(t, dir, ['hook', 'install', '--fail-on', 'bad'])).code, 2);
  assert.equal((await cli(t, dir, ['hook', 'install', '--timeout-seconds', '9999'])).code, 2);
  assert.equal((await cli(t, dir, ['hook', 'frobnicate'])).code, 2);
});

/** Runs the generated hook with a stub `pullpilot` that exits with `stubStatus`. */
function runHook(t, dir, stubStatus, extraEnv = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-stub-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bin, 'pullpilot'), `#!/bin/sh\necho "$@" > "${bin}/args"\nexit ${stubStatus}\n`, { mode: 0o755 });
  const file = path.join(bin, 'hook.sh');
  fs.writeFileSync(file, hook.script({ failOn: 'high', seconds: 60, cliPath: '/nonexistent/pullpilot.cjs' }), { mode: 0o755 });
  const cleanEnv = { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, ...extraEnv };
  const result = spawnSync('sh', [file], { cwd: dir, env: cleanEnv, encoding: 'utf8' });
  return { ...result, args: fs.existsSync(path.join(bin, 'args')) ? fs.readFileSync(path.join(bin, 'args'), 'utf8').trim() : null };
}

test('the hook blocks only on the findings exit code; every other outcome lets the commit through', t => {
  const dir = makeRepo(t);
  const blocked = runHook(t, dir, hook.EXIT_FINDINGS);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /git commit --no-verify/);
  assert.equal(blocked.args, 'review --staged --fast --fail-open --fail-on high --timeout-seconds 60');
  for (const status of [0, 1, 2, 127, 130]) assert.equal(runHook(t, dir, status).status, 0, `exit ${status}`);
});

test('the hook is skipped in CI and with PULLPILOT_SKIP, and passes when pullpilot is not installed', t => {
  const dir = makeRepo(t);
  assert.equal(runHook(t, dir, hook.EXIT_FINDINGS, { CI: 'true' }).status, 0);
  assert.equal(runHook(t, dir, hook.EXIT_FINDINGS, { PULLPILOT_SKIP: '1' }).status, 0);
  const file = path.join(os.tmpdir(), `pp-hook-${process.pid}.sh`);
  t.after(() => fs.rmSync(file, { force: true }));
  fs.writeFileSync(file, hook.script({ failOn: 'high', seconds: 60, cliPath: '/nonexistent/x.cjs' }));
  const result = spawnSync('/bin/sh', [file], { cwd: dir, env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /not installed, skipping review/);
});

test('the real hook runs on git commit and git commit --no-verify skips it', t => {
  const dir = makeRepo(t);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-stub-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bin, 'pullpilot'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
  assert.equal(hook.install({ root: dir, env, cliPath: '/x' }).status, 'INSTALLED');
  write(dir, { 'a.js': 'a\n' });
  run(dir, ['add', 'a.js']);
  const gitEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  delete gitEnv.CI;
  const blocked = spawnSync('git', ['commit', '-q', '-m', 'x'], { cwd: dir, env: gitEnv, encoding: 'utf8' });
  assert.equal(blocked.status, 1);
  const skipped = spawnSync('git', ['commit', '-q', '--no-verify', '-m', 'x'], { cwd: dir, env: gitEnv, encoding: 'utf8' });
  assert.equal(skipped.status, 0);
});
