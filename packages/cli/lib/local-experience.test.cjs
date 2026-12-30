'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { main } = require('./main.cjs');
const { makeRepo, write, sink, tempConfigDir, commitAll } = require('./fixtures.cjs');

// Fake providers here do not run the tool protocol; review investigation is covered in investigation.test.cjs.
const singlePass = argv => argv[0] === 'review' && !argv.some(a => /^--(no-)?investigate$/.test(a)) ? [...argv, '--no-investigate'] : argv;
async function cli(t, cwd, args, { provider, tty = false } = {}) {
  args = singlePass(args);
  const stdout = sink(), stderr = sink(); stderr.isTTY = tty;
  let constructed = 0;
  const code = await main(args, { cwd, env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_RULE_DISCOVERY: 'off' }, stdout, stderr,
    createProvider: () => { constructed++; if (!provider) throw Error('Unexpected provider in keyless workflow'); return provider; } });
  return { code, out: stdout.text(), err: stderr.text(), constructed };
}
function changed(t, extra = {}) { const root = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n', ...extra }); write(root, { 'src/app.js': 'module.exports = 2;\n' }); return root; }

test('one keyless command groups changes and supplies the exact group rules/diff', async t => {
  const root = changed(t); write(root, { 'src/app.test.js': 'assert.equal(app(), 2);\n', '.aipr.yml': 'guidelines: [Preserve input ordering]\n' });
  const plan = await cli(t, root, ['delegate', 'review', '--json']); assert.equal(plan.code, 0, plan.err); assert.equal(plan.constructed, 0);
  const p = JSON.parse(plan.out); assert.equal(p.coverage.reviewed, 0); assert.ok(p.coverage.pending >= 2);
  assert.ok(p.groups.every(g => g.reason && g.estimatedSourceTokens > 0 && Array.isArray(g.readCommand)));
  const group = await cli(t, root, p.groups[0].readCommand.slice(1)); assert.equal(group.code, 0, group.err);
  assert.match(group.out, /^Group 1 of \d+:/); assert.match(group.out, /^1 \+module\.exports = 2/m); assert.match(group.out, /^-module\.exports/m);
  assert.doesNotMatch(group.out, /PULL PILOT REVIEW RULES/);
  assert.match((await cli(t, root, p.rulesCommand.slice(1))).out, /Preserve input ordering/);
  const source = JSON.parse((await cli(t, root, [...p.groups[0].readCommand.slice(1), '--json'])).out);
  assert.ok(source.files.every(f => f.status === 'PENDING'));
  const human = await cli(t, root, ['delegate', 'review']); assert.match(human.out, /Say to your installed agent skill/); assert.match(human.out, /Why:/);
});

test('group identity changes when source or owner rules change, and pinned targets survive group commands', async t => {
  const root = changed(t); const first = JSON.parse((await cli(t, root, ['delegate', 'review', '--json'])).out).groups[0];
  write(root, { 'src/app.js': 'module.exports = 3;\n' });
  assert.notEqual((await cli(t, root, first.readCommand.slice(1))).code, 0);
  const next = JSON.parse((await cli(t, root, ['delegate', 'review', '--json'])).out).groups[0];
  write(root, { '.aipr.yml': 'guidelines: [Preserve tenant ownership]\n' });
  assert.notEqual((await cli(t, root, next.readCommand.slice(1))).code, 0);
  const commit = commitAll(root, 'change');
  const pinned = JSON.parse((await cli(t, root, ['delegate', 'review', '--commit', commit, '--json'])).out).groups[0];
  assert.ok(pinned.readCommand.includes(commit));
  assert.equal((await cli(t, root, pinned.readCommand.slice(1))).code, 0);
});

test('delegation explicitly excludes sensitive, binary and oversized source without leaking their contents', async t => {
  const root = changed(t, { '.env': 'PRIVATE_FIXTURE=old\n' });
  write(root, { '.env': 'PRIVATE_FIXTURE=never-send-this\n', 'blob.bin': Buffer.from([0, 1, 2]), 'large.js': 'x'.repeat(70000) });
  const p = JSON.parse((await cli(t, root, ['delegate', 'review', '--json'])).out);
  for (const [name, reason] of [['.env', 'SENSITIVE_FILE'], ['blob.bin', 'BINARY_DIFF'], ['large.js', 'GROUP_BYTE_LIMIT']]) {
    assert.equal(p.files.find(f => f.path === name)?.reason, reason, name);
  }
  for (const g of p.groups) assert.doesNotMatch((await cli(t, root, g.readCommand.slice(1))).out, /never-send-this/);
  const human = (await cli(t, root, ['delegate', 'review'])).out;
  assert.match(human, /Skipped 3 files:/);
  assert.match(human, /- \.env — may hold passwords or keys/); assert.match(human, /- blob\.bin — a binary file/);
  assert.match(human, /- large\.js — too big to fit in one group/); assert.doesNotMatch(human, /SENSITIVE_FILE|BINARY_DIFF|GROUP_BYTE_LIMIT/);
  const report = (await cli(t, root, ['delegate', 'review', '--markdown'])).out;
  assert.match(report, /may hold passwords or keys, so it is never sent \(` SENSITIVE_FILE `\)/);
});

test('human plan names each group by number, lists one file per line and says why files sit together', async t => {
  const root = changed(t, { 'lib/util.js': 'module.exports = 1;\n', 'docs/a.md': 'old\n', 'web/b.css': 'a {}\n' });
  write(root, { 'src/app.test.js': 'assert.equal(app(), 2);\n', 'lib/main.js': "require('./util');\n", 'lib/util.js': 'module.exports = 2;\n',
    'docs/a.md': 'new\n', 'web/b.css': 'b {}\n' });
  const p = JSON.parse((await cli(t, root, ['delegate', 'review', '--json'])).out);
  const reasons = p.groups.map(g => g.reason).join('\n');
  assert.match(reasons, /app\.js with its test app\.test\.js/); assert.match(reasons, /main\.js uses util\.js/);
  assert.ok(p.groups.every(g => /^g_[0-9a-f]{64}$/.test(g.id)), 'agents still get full group IDs');
  const human = (await cli(t, root, ['delegate', 'review'])).out;
  assert.match(human, /^Group 1 · \d+ files? · ~\d+ tokens$/m); assert.doesNotMatch(human, /g_[0-9a-f]{64}/);
  for (const file of ['src/app.js', 'src/app.test.js', 'lib/main.js', 'lib/util.js', 'docs/a.md', 'web/b.css']) assert.match(human, new RegExp(`^  - ${file.replace('.', '\\.')}$`, 'm'));
  assert.match(human, /^6 files to review in \d+ groups? \(~\d+ tokens\), 0 skipped\.$/m);
});

test('large multi-file changes are batched without raising the provider request limit', async t => {
  const root = changed(t); write(root, Object.fromEntries(['a', 'b', 'c'].map(n => [`src/${n}.js`, 'const item = 1;\n'.repeat(1800)])));
  const response = await cli(t, root, ['delegate', 'review', '--json']); assert.equal(response.code, 0, response.err);
  const p = JSON.parse(response.out); assert.equal(p.coverage.pending, 4); assert.ok(p.groups.length > 1);
  assert.ok(p.groups.every(g => g.diffBytes <= 64 * 1024));
});

test('combined JSON/Markdown exports are valid and existing reports stop a provider before dispatch', async t => {
  const root = changed(t), directory = path.join(root, 'reports');
  const result = await cli(t, root, ['delegate', 'review', '--json', '--markdown', '--output', directory]);
  assert.equal(result.code, 0, result.err); const p = JSON.parse(result.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'report.json'))), p);
  assert.match(fs.readFileSync(path.join(directory, 'report.md'), 'utf8'), /Preparation only/);
  const previous = fs.readFileSync(path.join(directory, 'report.json'), 'utf8');
  const blocked = await cli(t, root, ['review', '--output', directory]);
  assert.equal(blocked.code, 1); assert.equal(blocked.constructed, 0); assert.match(blocked.err, /already exists/);
  assert.equal(fs.readFileSync(path.join(directory, 'report.json'), 'utf8'), previous);
  assert.equal((await cli(t, root, ['scan', '.', '--json', '--markdown'])).code, 2);
});

test('provider Markdown escapes untrusted finding text and retains coverage', async t => {
  const root = changed(t); const provider = { analyzeCode: async () => [{ filePath: 'src/app.js', lineNumber: 1,
    agentType: 'BUG', priority: 'HIGH', issue: '<script>bad()</script> | row', suggestion: 'Preserve valid inputs' }] };
  const result = await cli(t, root, ['review', '--markdown'], { provider });
  assert.equal(result.code, 0, result.err); assert.match(result.out, /&lt;script&gt;/); assert.doesNotMatch(result.out, /<script>/);
  assert.match(result.out, /REVIEWED/); assert.match(result.out, /Preserve valid inputs/);
});

test('scan progress stays on stderr and the manifest explains grouping without claiming review', async t => {
  const root = changed(t, { 'README.md': 'unchanged\n' });
  const result = await cli(t, root, ['scan', '.', '--json', '--progress']); assert.equal(result.code, 0, result.err);
  const p = JSON.parse(result.out); assert.equal(p.coverage.reviewed, 0); assert.ok(p.groups[0].reason); assert.ok(p.groups[0].estimatedSourceTokens > 0);
  assert.match(result.err, /Selecting full-project source/); assert.match(result.err, /not reviewed/);
  const silent = await cli(t, root, ['scan', '.', '--no-progress'], { tty: true }); assert.equal(silent.err, '');
  const markdown = await cli(t, root, ['scan', '.', '--markdown']); assert.match(markdown.out, /Why grouped/);
  assert.match(markdown.out, /^# Pull Pilot audit plan$/m); assert.match(markdown.out, /performs the audit\./);
  assert.match((await cli(t, root, ['delegate', 'review', '--markdown'])).out, /^# Pull Pilot review plan$/m);
});

test('rules and context take --json like the report commands, and refuse report-only flags', async t => {
  const root = changed(t);
  const short = await cli(t, root, ['rules', 'check', 'src/app.js', '--json']); assert.equal(short.code, 0, short.err);
  assert.deepEqual(JSON.parse(short.out), JSON.parse((await cli(t, root, ['rules', 'check', 'src/app.js', '--format', 'json'])).out));
  assert.equal((await cli(t, root, ['rules', 'discover', '--json'])).code, 0);
  assert.equal((await cli(t, root, ['rules', 'check', 'src/app.js', '--json', '--format', 'text'])).code, 2);
  const context = await cli(t, root, ['context', 'find', 'app', '--json']); assert.equal(context.code, 0, context.err);
  assert.ok(JSON.parse(context.out).data.paths.includes('src/app.js'));
  for (const args of [['rules', 'check', 'src/app.js', '--markdown'], ['context', 'find', 'app', '--output', 'out']]) {
    const refused = await cli(t, root, args); assert.equal(refused.code, 2); assert.match(refused.err, /accepts --json, but not --markdown/);
  }
  assert.equal((await cli(t, root, ['config', 'show', '--json'])).code, 2);
});

test('project integration installer is dry-runnable, idempotent and works without a provider', async t => {
  const root = changed(t);
  const dry = await cli(t, root, ['agents', 'install', 'all', '--dry-run', '--json']); assert.equal(dry.code, 0, dry.err);
  assert.equal(JSON.parse(dry.out).files.length, 10); assert.equal(fs.existsSync(path.join(root, '.agents')), false);
  const install = await cli(t, root, ['agents', 'install', 'all', '--json']); assert.equal(install.code, 0, install.err); assert.equal(install.constructed, 0);
  assert.ok(fs.existsSync(path.join(root, '.agents/skills/pull-pilot/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/pull-pilot-delegate/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.cline/skills/pull-pilot-scan/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.cursor/rules/pullpilot.mdc')));
  const again = JSON.parse((await cli(t, root, ['agents', 'install', 'all', '--json'])).out);
  assert.ok(again.files.every(f => f.status === 'UNCHANGED'));
});

test('copilot, gemini and windsurf install the shared .agents/skills files and say who reads them', async t => {
  const codex = JSON.parse((await cli(t, changed(t), ['agents', 'install', 'codex', '--dry-run', '--json'])).out).files.map(f => f.path);
  for (const name of ['copilot', 'gemini', 'windsurf']) {
    const root = changed(t);
    const result = await cli(t, root, ['agents', 'install', name, '--json']); assert.equal(result.code, 0, result.err);
    const files = JSON.parse(result.out).files;
    assert.deepEqual(files.map(f => f.path), codex, name);
    assert.ok(files.every(f => f.readBy.includes({ copilot: 'GitHub Copilot CLI', gemini: 'Gemini CLI', windsurf: 'Windsurf' }[name])));
    assert.ok(fs.existsSync(path.join(root, '.agents/skills/pull-pilot/SKILL.md')));
    assert.equal(fs.existsSync(path.join(root, '.claude')), false, 'only the shared folder is written');
  }
  const text = (await cli(t, changed(t), ['agents', 'install', 'all', '--dry-run'])).out;
  assert.match(text, /\.agents\/skills\/pull-pilot\/SKILL\.md" \(Codex, GitHub Copilot CLI, Gemini CLI, Windsurf\)/);
  assert.match(text, /pullpilot\.mdc" \(Cursor\)/);
  const unknown = await cli(t, changed(t), ['agents', 'install', 'emacs']);
  assert.equal(unknown.code, 1); assert.match(unknown.err, /copilot, gemini, windsurf or all/);
});

test('installer preflights every conflict and --force leaves unrelated agent configuration alone', async t => {
  const root = changed(t); write(root, { '.cline/skills/pull-pilot/SKILL.md': 'custom', 'AGENTS.md': 'User-owned instructions' });
  const blocked = await cli(t, root, ['agents', 'install', 'all']); assert.equal(blocked.code, 1); assert.equal(fs.existsSync(path.join(root, '.agents')), false);
  const dry = await cli(t, root, ['agents', 'install', 'all', '--dry-run', '--json']); assert.equal(dry.code, 1); assert.equal(JSON.parse(dry.out).status, 'CONFLICT');
  assert.equal((await cli(t, root, ['agents', 'install', 'all', '--force'])).code, 0);
  assert.equal(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), 'User-owned instructions');
});

test('installer refuses symlinked integration directories even with --force', async t => {
  const root = changed(t), outside = tempConfigDir(t);
  fs.symlinkSync(outside, path.join(root, '.agents'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = await cli(t, root, ['agents', 'install', 'codex', '--force']); assert.equal(result.code, 1); assert.match(result.err, /symlink/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('a large file is read in numbered parts that each fit one page, and nothing is lost', async t => {
  const root = changed(t); write(root, { 'src/big.js': Array.from({ length: 2000 }, (_, i) => `const item${i} = ${i};\n`).join('') });
  const p = JSON.parse((await cli(t, root, ['delegate', 'review', '--json'])).out);
  const parts = p.groups.filter(g => g.paths.includes('src/big.js'));
  assert.ok(parts.length > 1); assert.deepEqual(parts.map(g => g.part), parts.map((_, i) => i + 1));
  assert.equal(p.files.filter(f => f.path === 'src/big.js').length, 1);
  assert.equal(p.files.find(f => f.path === 'src/big.js').groupIds.length, parts.length);
  const numbers = [];
  for (const g of parts) {
    const { out } = await cli(t, root, g.readCommand.slice(1));
    assert.ok(out.length < 26_000, `part is ${out.length} characters`);
    for (const m of out.matchAll(/^ *(\d+) \+const item(\d+) /gm)) { assert.equal(Number(m[1]), Number(m[2]) + 1); numbers.push(Number(m[2])); }
  }
  assert.deepEqual(numbers, Array.from({ length: 2000 }, (_, i) => i));
});

test('a long context read returns one page and says where to continue', async t => {
  const root = changed(t); write(root, { 'src/long.js': Array.from({ length: 400 }, (_, i) => `const item${i} = ${i};\n`).join('') });
  const read = async args => JSON.parse((await cli(t, root, ['context', 'read', 'src/long.js', ...args])).out).data;
  const first = await read(['--start-line', '1', '--end-line', '400']);
  assert.ok(first.lines.length > 0); assert.equal(first.lines[0].line, 1);
  assert.equal(first.nextStartLine, first.lines.at(-1).line + 1);
  const rest = await read(['--start-line', '300', '--end-line', '380']); assert.equal(rest.lines[0].line, 300);
});

test('the brief plan stays small for a change over 100 files, and its short IDs and rules work', async t => {
  const names = Array.from({ length: 130 }, (_, i) => `src/module-${i}.js`);
  const root = changed(t); write(root, Object.fromEntries(names.map(name => [name, 'module.exports = 2;\n'])));
  const brief = (await cli(t, root, ['delegate', 'review', '--brief'])).out;
  assert.ok(brief.length < 130 * 40 + 3000, `brief plan is ${brief.length} characters`);
  for (const name of names) assert.ok(brief.includes(name), name);
  const id = /^g_[0-9a-f]{12}(?=  )/m.exec(brief)[0];
  assert.match((await cli(t, root, ['delegate', 'review', '--group', id])).out, /^Group 1 of /);
  const rules = await cli(t, root, ['delegate', 'rules']);
  assert.match(rules.out, /PULL PILOT REVIEW RULES/);
});
