'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('./main.cjs');
const engine = require('./engine.cjs');
const scan = require('./scan.cjs');
const { makeRepo, write, run, sink, tempConfigDir } = require('./fixtures.cjs');

async function cli(t, cwd, args, env = {}) {
  const stdout = sink(), stderr = sink();
  const code = await main(args, { cwd, env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), ...env }, stdout, stderr,
    createProvider: () => { throw new Error('A delegated scan must never construct an API provider'); } });
  return { code, out: stdout.text(), err: stderr.text() };
}

test('full scan includes unchanged and untracked files, with pending coverage and no API key', async t => {
  const dir = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n', 'src/app.test.js': 'test("works", () => {});\n' });
  write(dir, { 'new.py': 'print("hello")\n' });
  const result = await cli(t, dir, ['scan', '.', '--format', 'json']);
  assert.equal(result.code, 0, result.err);
  const manifest = JSON.parse(result.out);
  assert.equal(manifest.execution, 'DELEGATED');
  assert.deepEqual(manifest.files.map(file => file.path), ['new.py', 'src/app.js', 'src/app.test.js']);
  assert.equal(manifest.coverage.reviewed, 0);
  assert.equal(manifest.coverage.pending, 3);
  assert.equal(manifest.status, 'READY_FOR_AGENT');
  assert.ok(manifest.files.every(file => file.status === 'PENDING'));
  assert.ok(!result.out.includes('module.exports'), 'manifest must not contain source');
  assert.equal(manifest.branch.current, 'main');
  assert.match(manifest.instructions, /ask whether to audit it/);
  const alias = await cli(t, dir, ['delegate', 'scan', 'src', '--format', 'json']);
  assert.deepEqual(JSON.parse(alias.out).files.map(file => file.path), ['src/app.js', 'src/app.test.js']);
});

test('scan groups files with what they import and code with its test, and prints a readable plan', async t => {
  // Seven files so a folder-only grouping would split the caller from its dependency.
  const dir = makeRepo(t, { 'src/routes/pay.js': "const { pay } = require('../services/payment');\n",
    'src/services/payment.js': 'module.exports.pay = () => 1;\n', 'src/services/payment.test.js': "require('./payment');\n",
    ...Object.fromEntries(['a', 'b', 'c', 'd'].map(n => [`src/routes/${n}.js`, `module.exports = '${n}';\n`])), '.env': 'SECRET_FIXTURE=x\n' });
  const manifest = JSON.parse((await cli(t, dir, ['scan', '.', '--json'])).out);
  const pay = manifest.groups.find(group => group.paths.includes('src/routes/pay.js'));
  assert.ok(pay.paths.includes('src/services/payment.js'), 'caller and dependency share a group');
  const service = manifest.groups.find(group => group.paths.includes('src/services/payment.js'));
  assert.ok(service.paths.includes('src/services/payment.test.js'), 'code and its test share a group');
  assert.match(pay.reason, /pay\.js uses payment\.js/);
  assert.ok(manifest.files.filter(file => file.status === 'PENDING').every(file => manifest.groups.some(g => g.id === file.groupId && g.paths.includes(file.path))));
  const text = (await cli(t, dir, ['scan', '.'])).out;
  assert.match(text, /^Group 1 · \d+ files? · ~\d+ tokens$/m); assert.doesNotMatch(text, /g_[0-9a-f]{64}/);
  assert.match(text, /^  - src\/routes\/pay\.js$/m); assert.match(text, /^  - \.env — may hold passwords or keys/m);
  assert.match(text, /Audit this project with Pull Pilot/);
});

test('scope works from subdirectories and as an explicit file path', async t => {
  const dir = makeRepo(t, { 'src/app.js': 'x\n', 'other.py': 'y\n' });
  const nested = await cli(t, path.join(dir, 'src'), ['scan', '--format', 'json']);
  assert.equal(JSON.parse(nested.out).scope, 'src');
  assert.deepEqual(JSON.parse(nested.out).files.map(file => file.path), ['src/app.js']);
  const file = await cli(t, dir, ['scan', '--path', 'other.py', '--format', 'json']);
  assert.deepEqual(JSON.parse(file.out).files.map(file => file.path), ['other.py']);
});

test('groups return full numbered source and path-scoped rules, without changed-line restrictions', async t => {
  const dir = makeRepo(t, { 'src/Main.java': 'class Main {\n  void run() {}\n}\n',
    '.aipr.yml': 'review_rules:\n  version: 1\n  builtin_packs: true\n  scoped:\n    - id: java-policy\n      include: ["src/**/*.java"]\n      guideline: Preserve transaction rollback\n' });
  const env = { REVIEW_RULE_PACKS_MODE: 'on' };
  const manifest = JSON.parse((await cli(t, dir, ['scan', 'src', '--format', 'json'], env)).out);
  assert.deepEqual(manifest.groups[0].packIds, ['java']);
  const result = await cli(t, dir, ['scan', 'src', '--group', manifest.groups[0].id, '--format', 'json'], env);
  assert.equal(result.code, 0, result.err);
  const group = JSON.parse(result.out);
  assert.match(group.files[0].numberedSource, /^1 \| class Main \{\n2 \|   void run\(\) \{\}/);
  assert.match(group.rules, /including unchanged lines/);
  assert.match(group.rules, /Preserve transaction rollback/);
  assert.doesNotMatch(group.rules, /Only comment on changed lines|Compare the before and after behavior/);
  assert.equal(group.files[0].lineCount, 3);
  const text = await cli(t, dir, ['scan', 'src', '--group', manifest.groups[0].id], env);
  assert.match(text.out, /FILE "src\/Main.java"/);
});

test('exclusions are explicit and sensitive, generated, binary, ignored and deleted files are not supplied', async t => {
  const dir = makeRepo(t, { 'app.js': 'safe\n', '.env': 'DO_NOT_EMIT_SECRET\n',
    'nested/node_modules/dependency.js': 'dependency\n', 'deleted.js': 'gone\n', 'blob.bin': Buffer.from([0, 1, 2]),
    'ignored.txt': 'ignored\n', '.gitignore': 'hidden-untracked.txt\n', '.aipr.yml': 'ignore: [ignored.txt]\n' });
  fs.unlinkSync(path.join(dir, 'deleted.js'));
  write(dir, { 'hidden-untracked.txt': 'not enumerated\n' });
  const result = await cli(t, dir, ['scan', '--format', 'json']);
  const files = JSON.parse(result.out).files;
  for (const [name, reason] of [['.env', 'SENSITIVE_FILE'], ['nested/node_modules/dependency.js', 'GENERATED_OR_DEPENDENCY'],
    ['blob.bin', 'BINARY_OR_NON_UTF8'], ['ignored.txt', 'IGNORE_RULE'], ['deleted.js', 'MISSING_FILE']]) {
    assert.equal(files.find(file => file.path === name)?.reason, reason, name);
  }
  assert.ok(!files.some(file => file.path === 'hidden-untracked.txt'));
  assert.doesNotMatch(result.out, /DO_NOT_EMIT_SECRET/);
});

test('bounded selection records every omitted file instead of claiming complete coverage', t => {
  const dir = makeRepo(t, { 'a.js': 'a\n', 'b.js': 'b\n', 'c.js': 'longer\n' });
  const backend = engine.loadBackend(), { config: aiprConfig } = engine.loadRepoConfig(dir, backend);
  const data = scan.plan({ backend, root: dir, cwd: dir, aiprConfig,
    limits: { ...scan.LIMITS, maxFiles: 1 } });
  assert.deepEqual(data.manifest.files.map(file => file.status), ['PENDING', 'SKIPPED', 'SKIPPED']);
  assert.equal(data.manifest.files[1].reason, 'FILE_LIMIT');
  assert.equal(data.manifest.coverage.reviewed, 0);
  const small = scan.plan({ backend, root: dir, cwd: dir, aiprConfig, limits: { ...scan.LIMITS, maxFileBytes: 3 } });
  assert.equal(small.manifest.files.find(file => file.path === 'c.js').reason, 'FILE_TOO_LARGE');
  const groupLimit = scan.plan({ backend, root: dir, cwd: dir, aiprConfig, limits: { ...scan.LIMITS, maxGroupBytes: 4 } });
  assert.ok(groupLimit.manifest.files.every(file => file.reason === 'GROUP_BYTE_LIMIT'));
  const byteLimit = scan.plan({ backend, root: dir, cwd: dir, aiprConfig, limits: { ...scan.LIMITS, maxTotalBytes: 2 } });
  assert.equal(byteLimit.manifest.files.find(file => file.path === 'b.js').reason, 'TOTAL_BYTE_LIMIT');
});

test('stable group IDs invalidate after source or policy changes', async t => {
  const dir = makeRepo(t, { 'app.js': 'original\n' });
  const args = ['scan', '.', '--format', 'json'];
  const first = JSON.parse((await cli(t, dir, args)).out).groups[0].id;
  assert.equal(JSON.parse((await cli(t, dir, args)).out).groups[0].id, first);
  write(dir, { '.aipr.yml': 'guidelines: [Preserve tenant isolation]\n' });
  const policyStale = await cli(t, dir, ['scan', '.', '--group', first]);
  assert.equal(policyStale.code, 1);
  const current = JSON.parse((await cli(t, dir, args)).out).groups.find(group => group.paths.includes('app.js')).id;
  write(dir, { 'app.js': 'changed\n' });
  const stale = await cli(t, dir, ['scan', '.', '--group', current]);
  assert.equal(stale.code, 1); assert.match(stale.err, /source\/configuration changed/);
});

test('symlinks and external scan paths are rejected without reading external content', async t => {
  const dir = makeRepo(t, { 'app.js': 'safe\n' });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'private.js'), 'EXTERNAL_CONTENT\n');
  fs.symlinkSync(outside, path.join(dir, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
  const read = scan.readSource(dir, 'external/private.js');
  assert.equal(read.reason, 'SYMLINK');
  const result = await cli(t, dir, ['scan', outside]);
  assert.equal(result.code, 1); assert.match(result.err, /inside the Git repository/);
  assert.doesNotMatch(result.out, /EXTERNAL_CONTENT/);
  fs.writeFileSync(path.join(outside, '.aipr.yml'), 'guidelines: [EXTERNAL_RULE]\n');
  fs.symlinkSync(outside, path.join(dir, '.github'), process.platform === 'win32' ? 'junction' : 'dir');
  const externalRules = await cli(t, dir, ['scan']);
  assert.equal(externalRules.code, 1); assert.match(externalRules.err, /Rules file must stay inside/);
  assert.doesNotMatch(externalRules.out + externalRules.err, /EXTERNAL_RULE/);
});

test('clean and empty workspaces never create an unknown preview entry', async t => {
  const dir = makeRepo(t, { 'app.js': 'unchanged\n' });
  const result = await cli(t, dir, ['delegate', 'preview']);
  assert.deepEqual(JSON.parse(result.out).files, []);
  const empty = makeRepo(t, {});
  assert.equal(JSON.parse((await cli(t, empty, ['scan', '--format', 'json'])).out).coverage.pending, 0);
  assert.equal(run(dir, ['status', '--porcelain']), '');
});

test('scan rejects ambiguous targets and diff-only flags as bad usage', async t => {
  const dir = makeRepo(t);
  for (const args of [['scan', '.', 'src'], ['scan', '--commit', 'HEAD'], ['scan', '--format', 'xml'],
    ['scan', '.', '--path', 'src'], ['scan', '--', 'src'], ['review', '--group', 'g_any']]) {
    const result = await cli(t, dir, args);
    assert.equal(result.code, 2, args.join(' '));
  }
});

test('scan names the checked-out branch, warns when it trails main, and tells the agent to ask first', async t => {
  const dir = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n' });
  run(dir, ['checkout', '-q', '-b', 'staging']);
  run(dir, ['checkout', '-q', 'main']);
  write(dir, { 'src/app.js': 'module.exports = 2;\n' });
  run(dir, ['commit', '-qam', 'main moves on']);
  run(dir, ['checkout', '-q', 'staging']);
  const manifest = JSON.parse((await cli(t, dir, ['scan', '.', '--json'])).out);
  assert.equal(manifest.branch.current, 'staging');
  assert.equal(manifest.branch.behind, 1);
  const text = (await cli(t, dir, ['scan', '.'])).out;
  assert.match(text, /Branch: staging \([0-9a-f]{7}\)\. WARNING: 1 commit behind main/);
  assert.match(text, /Agents: Before auditing, tell the user which branch/);
  const md = (await cli(t, dir, ['scan', '.', '--markdown'])).out;
  assert.match(md, /1 commit behind main/);
});
