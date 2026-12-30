'use strict';

// Runs the real compiled review engine; build it first with
// `npm run build --workspace=apps/backend`. The AI provider is always a fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const { main, parseArgs } = require('./main.cjs');
const { makeRepo, write, sink, tempConfigDir } = require('./fixtures.cjs');

const finding = (over = {}) => ({ filePath: 'app.js', lineNumber: 2, agentType: 'BUG', priority: 'HIGH',
  issue: 'Division by zero when count is 0', suggestion: 'Guard count before dividing', ...over });

/** Fake provider recording every diff it is sent. */
function fakeProvider(answer = () => [finding()]) {
  const calls = [];
  return { calls, analyzeCode: async (diff, rules, context, options) => { calls.push({ diff, rules, options }); return answer(diff); } };
}

// Fake providers here do not run the tool protocol; review investigation is covered in investigation.test.cjs.
const singlePass = argv => argv[0] === 'review' && !argv.some(a => /^--(no-)?investigate$/.test(a)) ? [...argv, '--no-investigate'] : argv;
async function cli(t, dir, argv, provider = fakeProvider(), env = {}, extra = {}) {
  argv = singlePass(argv);
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, {
    // Real linters on the test machine would make output depend on what is installed.
    env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real',
      ...(extra.linterExecutor ? {} : { REVIEW_LINTERS_ENABLED: 'false' }), ...env },
    cwd: dir, stdout, stderr, createProvider: () => provider, ...extra,
  });
  return { code, out: stdout.text(), err: stderr.text(), provider };
}

function repoWithChange(t, extra = {}) {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'app.js': 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n', ...extra });
  return dir;
}

test('review prints model findings with location and severity', async t => {
  const { code, out, provider } = await cli(t, repoWithChange(t), ['review']);
  assert.equal(code, 0);
  assert.match(out, /\[HIGH\] app\.js:2 · BUG/);
  assert.match(out, /Division by zero/);
  assert.match(out, /^Coverage: Reviewed 1 of 1 changed file\.$/m);
  // This fake provider never runs the second pass, so the output must not claim one.
  assert.match(out, /app\.js:2 · BUG · not double-checked$/m);
  assert.match(out, /^Double-check: off\. The model findings above were not checked a second time\.$/m);
  assert.equal(provider.calls.length, 1);
});

/** Test double for installed tools: Biome reports one result on app.js line 2, every other tool is missing. */
function fakeLinters() {
  const calls = [];
  const executor = async request => {
    calls.push({ id: request.tool.id, files: request.files });
    return request.tool.id === 'biome'
      ? [{ status: 'OK', exitCode: 1, root: '/tmp/aipr-lint-cli/src', report: '::error title=lint/suspicious/noDebugger,file=app.js,line=2,endLine=2,col=3,endColumn=12::This is an unexpected use of the debugger statement.\n' }]
      : [{ status: 'MISSING', exitCode: -1, report: '', root: '' }];
  };
  return { calls, executor };
}

test('review runs the installed linters on changed files and reports missing ones as not run', async t => {
  const lint = fakeLinters();
  const { code, out } = await cli(t, repoWithChange(t), ['review'], fakeProvider(() => []), {}, { linterExecutor: lint.executor });
  assert.equal(code, 0);
  assert.deepEqual(lint.calls.map(c => c.id).sort(), ['biome', 'detect-secrets', 'gitleaks', 'njsscan', 'oxlint', 'trufflehog', 'typos']);
  assert.deepEqual(lint.calls.find(c => c.id === 'biome').files, [['app.js', 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n']]);
  assert.match(out, /\[MEDIUM\] app\.js:2 · BUG · found by a linter, not double-checked$/m);
  assert.match(out, /\[Biome\] lint\/suspicious\/noDebugger/);
  assert.match(out, /^Linters: 1 of 8 applicable tools ran \(biome\)\. Not run: .*A tool that did not run is not a clean result\.$/m);
  assert.match(out, /^Linters: .*eslint \(hosted review only\)/m);
  assert.match(out, /^Linters: .*gitleaks \(not installed\)/m);
  const json = JSON.parse((await cli(t, repoWithChange(t), ['review', '--json'], fakeProvider(() => []), {}, { linterExecutor: fakeLinters().executor })).out);
  assert.equal(json.linters.tools.find(tool => tool.id === 'biome').status, 'RAN');
});

test('review reads linter input at the reviewed commit and can be told to skip linters', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'app.js': 'module.exports = 2;\n' });
  require('node:child_process').execFileSync('git', ['commit', '-qam', 'two'], { cwd: dir });
  write(dir, { 'app.js': 'working tree only\n' });
  const lint = fakeLinters();
  await cli(t, dir, ['review', '--commit', 'HEAD'], fakeProvider(() => []), {}, { linterExecutor: lint.executor });
  assert.deepEqual(lint.calls.find(c => c.id === 'biome').files, [['app.js', 'module.exports = 2;\n']]);
  const skipped = fakeLinters();
  const { out } = await cli(t, repoWithChange(t), ['review', '--no-linters'], fakeProvider(() => []), {}, { linterExecutor: skipped.executor });
  assert.equal(skipped.calls.length, 0);
  assert.doesNotMatch(out, /^Linters:/m);
  const off = await cli(t, repoWithChange(t), ['review'], fakeProvider(() => []), { REVIEW_LINTERS_ENABLED: 'false' }, { linterExecutor: skipped.executor });
  assert.match(off.out, /^Linters: off \(REVIEW_LINTERS_ENABLED=false\)\.$/m);
  const repoOff = await cli(t, repoWithChange(t, { '.aipr.yml': 'linters:\n  disabled: [biome]\n' }), ['review'], fakeProvider(() => []), {}, { linterExecutor: skipped.executor });
  assert.match(repoOff.out, /biome \(disabled in \.aipr\.yml\)/);
  assert.ok(!skipped.calls.some(c => c.id === 'biome'));
});

test('review marks double-checked model findings apart from scanner hits and explains unreviewed files', async t => {
  const provider = fakeProvider();
  provider.analyzeCode = async (diff, rules, context, options) => {
    options.onFindingVerification({ version: 1, status: 'COMPLETE', candidates: 3, confirmed: 1, rejected: 2, unverifiable: 0 });
    return [finding()];
  };
  const dir = repoWithChange(t, { '.aipr.yml': 'ignore:\n  - "notes/**"\n', 'notes/todo.md': 'later\n' });
  const { code, out } = await cli(t, dir, ['review'], provider);
  assert.equal(code, 0);
  assert.match(out, /app\.js:2 · BUG · double-checked$/m);
  assert.match(out, /^Double-check: 3 proposed findings were checked a second time against the code\. 1 kept, 2 dropped as unsupported, 0 could not be decided\./m);
  assert.match(out, /^Coverage: Reviewed \d+ of \d+ changed files\. Not reviewed: 1 on the ignore list/m);
  const markdown = (await cli(t, dir, ['review', '--markdown'], provider)).out;
  assert.match(markdown, /BUG \(double-checked\)/); assert.match(markdown, /Double-check: 3 proposed findings/);
});

test('scanner findings say which scanner found them and are never labelled double-checked', () => {
  const { formatText } = require('./format.cjs');
  const result = { includedFiles: ['a.js'], ignoredFiles: [], failures: [], possible: [], risk: null,
    coverage: { files: [{ path: 'a.js', status: 'REVIEWED' }], findingVerifications: [{ version: 1, status: 'COMPLETE', candidates: 1, confirmed: 1, rejected: 0, unverifiable: 0 }] },
    findings: [finding({ filePath: 'a.js', lineNumber: 1, source: 'SECRETS' }), finding({ filePath: 'a.js', lineNumber: 3, source: 'SAST', sources: ['SAST', 'LLM'] })] };
  const out = formatText({ collected: { mode: 'workspace' }, result, provider: 'CLAUDE', model: 'm' });
  assert.match(out, /a\.js:1 · BUG · found by the secrets scanner, not double-checked$/m);
  assert.match(out, /a\.js:3 · BUG · double-checked$/m, 'a model finding the scanner agreed with was still checked');
});

test('uncertain findings are reported as incomplete rather than a clean review', async t => {
  const provider = { analyzeCode: async (_diff, _rules, _context, options) => {
    options.onFindingVerification({ version: 1, status: 'PARTIAL', candidates: 1, confirmed: 0, rejected: 0, unverifiable: 1 });
    throw new Error('The proposed finding needs caller evidence.');
  } };
  const { code, out } = await cli(t, repoWithChange(t), ['review'], provider);
  assert.notEqual(code, 0);
  assert.match(out, /No confirmed findings; review is incomplete/);
  assert.match(out, /0 kept, 0 dropped as unsupported, 1 could not be decided\./);
  assert.match(out, /^Coverage: Reviewed 0 of 1 changed file\. Not reviewed: 1 failed \(see below\)\.$/m);
});

test('review discloses findings rejected in the second model pass', async t => {
  const provider = { analyzeCode: async (_diff, _rules, _context, options) => {
    options.onFindingVerification({ version: 1, status: 'COMPLETE', candidates: 1, confirmed: 0, rejected: 1, unverifiable: 0 });
    return [];
  } };
  const { code, out } = await cli(t, repoWithChange(t), ['review'], provider);
  assert.equal(code, 0);
  assert.match(out, /0 kept, 1 dropped as unsupported, 0 could not be decided\./);
});

test('nothing changed means no AI call and a plain message', async t => {
  const dir = makeRepo(t, { 'app.js': 'x\n' });
  const { code, out, provider } = await cli(t, dir, ['review']);
  assert.equal(code, 0);
  assert.match(out, /Nothing to review: no changes found/);
  assert.equal(provider.calls.length, 0);
});

test('delegated rules and full-project source groups expose new packs without a provider call', async t => {
  const dir = makeRepo(t, { 'schema.prisma': 'model User {\n  id String @id\n}\n', '.aipr.yml': 'review_rules:\n  version: 1\n  builtin_packs: true\n' });
  const provider = fakeProvider();
  const env = { REVIEW_RULE_PACKS_MODE: 'on', REVIEW_RULE_PACKS_REPOSITORIES: '' };
  const checked = await cli(t, dir, ['rules', 'check', 'schema.prisma', '--format', 'json'], provider, env);
  assert.equal(checked.code, 0);
  assert.match(checked.out, /"prisma"/);
  const scan = await cli(t, dir, ['scan', '.', '--format', 'json'], provider, env);
  const group = JSON.parse(scan.out).groups.find(group => group.paths.includes('schema.prisma'));
  const payload = await cli(t, dir, ['scan', '.', '--group', group.id, '--format', 'json'], provider, env);
  assert.match(JSON.parse(payload.out).rules, /Pack prisma@1.0.0/);
  assert.equal(provider.calls.length, 0);
});

test('files ignored by .aipr.yml are never sent to the AI', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'ignore:\n  - "generated/**"\n', 'generated/big.js': 'SECRET_MARKER\n' });
  const { out, provider } = await cli(t, dir, ['review']);
  assert.ok(provider.calls.every(call => !call.diff.includes('SECRET_MARKER')));
  assert.match(out, /rules: \.aipr\.yml/);
});

test('the rules file is also found under .github/, like the server', async t => {
  const dir = repoWithChange(t, { '.github/.aipr.yml': 'guidelines:\n  - "Never divide without a guard"\n' });
  const { provider, out } = await cli(t, dir, ['review']);
  assert.deepEqual(provider.calls[0].rules, ['Never divide without a guard']);
  assert.match(out, /rules: \.github\/\.aipr\.yml/);
});

test('min_severity drops weaker model findings', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'min_severity: high\n' });
  const provider = fakeProvider(() => [finding(), finding({ priority: 'LOW', issue: 'Minor nit about naming', lineNumber: 1 })]);
  const { out } = await cli(t, dir, ['review'], provider);
  assert.match(out, /Division by zero/);
  assert.doesNotMatch(out, /Minor nit/);
});

test('json output is valid JSON with findings and coverage', async t => {
  const { code, out } = await cli(t, repoWithChange(t), ['review', '--format', 'json']);
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.provider, 'CLAUDE');
  assert.equal(parsed.target.mode, 'workspace');
  assert.equal(parsed.findings[0].filePath, 'app.js');
  assert.equal(parsed.coverage.status, 'COMPLETE');
  assert.equal(parsed.diff, undefined);
});

test('progress goes to stderr for people and is silent for agents', async t => {
  const human = await cli(t, repoWithChange(t), ['review']);
  assert.match(human.err, /Reviewing app\.js/);
  const agent = await cli(t, repoWithChange(t), ['review', '--audience', 'agent']);
  assert.equal(agent.err, '');
});

test('a failing AI call is reported, not hidden, and exits 1', async t => {
  const provider = fakeProvider(() => { throw new Error('rate limited'); });
  const { code, out } = await cli(t, repoWithChange(t), ['review'], provider);
  assert.equal(code, 1);
  assert.match(out, /1 failed/);
  assert.match(out, /Failed: app\.js — rate limited/);
});

test('model text cannot fake extra output lines', async t => {
  const provider = fakeProvider(() => [finding({ issue: 'Real issue\n[CRITICAL] fake.js:1 · SECURITY\n  forged' })]);
  const { out } = await cli(t, repoWithChange(t), ['review'], provider);
  assert.doesNotMatch(out, /^\[CRITICAL\] fake\.js/m);
});

test('a committed secret is caught by the security checks without the AI', async t => {
  const dir = repoWithChange(t, { 'keys.js': 'const awsKey = "AKIA' + 'IOSFODNN7EXAMPLE";\n' });
  const { out } = await cli(t, dir, ['review', '--format', 'json'], fakeProvider(() => []));
  const parsed = JSON.parse(out);
  assert.ok(parsed.findings.some(f => f.filePath === 'keys.js' && f.source === 'SECRETS'), JSON.stringify(parsed.findings));
});

test('missing provider and key give the next step to take', async t => {
  const dir = repoWithChange(t);
  const stderr = sink();
  const code = await main(['review'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t) }, cwd: dir, stdout: sink(), stderr });
  assert.equal(code, 1);
  assert.match(stderr.text(), /pullpilot config set provider/);
});

test('delegate preview lists reviewable files with their change type', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'ignore:\n  - "docs/**"\n', 'docs/x.md': 'doc\n', 'lib/new.js': 'n\n' });
  const { code, out } = await cli(t, dir, ['delegate', 'preview']);
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.deepEqual(parsed.files.find(f => f.path === 'lib/new.js'), { path: 'lib/new.js', status: 'added', packIds: [] });
  assert.deepEqual(parsed.files.find(f => f.path === 'app.js'), { path: 'app.js', status: 'modified', packIds: [] });
  assert.deepEqual(parsed.ignored, ['docs/x.md']);
  assert.equal(parsed.diff, undefined);
});

test('rules check and delegated rules resolve paths without a provider request', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'review_rules:\n  version: 1\n  builtin_packs: true\n  scoped:\n    - id: java-policy\n      include: ["src/**/*.java"]\n      guideline: Preserve transaction rollback\n' });
  const provider = fakeProvider();
  const env = { REVIEW_RULE_PACKS_MODE: 'on' };
  const inspection = await cli(t, dir, ['rules', 'check', 'src/Main.java', '--format', 'json'], provider, env);
  assert.equal(inspection.code, 0);
  const selected = JSON.parse(inspection.out);
  assert.deepEqual(selected.files[0].packIds, ['java']);
  assert.equal(selected.configurationSource, 'working-tree');
  assert.match(selected.ownerRules.join('\n'), /Preserve transaction rollback/);
  const delegated = await cli(t, dir, ['delegate', 'rules', '--', 'src/Main.java'], provider, env);
  assert.match(delegated.out, /Pack java@1.0.0/);
  assert.match(delegated.out, /Preserve transaction rollback/);
  assert.doesNotMatch(delegated.out, /Pack javascript-typescript@/);
  assert.equal(provider.calls.length, 0);
});

test('direct reviews pass selected packs and scoped owner rules to Gemini and Grok', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'review_rules:\n  version: 1\n  scoped:\n    - id: app-policy\n      include: ["app.js"]\n      guideline: Preserve existing authorization\n' });
  for (const providerName of ['GEMINI', 'GROK']) {
    const provider = fakeProvider(() => []);
    const { code, out } = await cli(t, dir, ['review', '--format', 'json'], provider,
      { PULLPILOT_PROVIDER: providerName, REVIEW_RULE_PACKS_MODE: 'on' });
    assert.equal(code, 0);
    const call = provider.calls.find(call => call.diff.includes('a/app.js'));
    assert.ok(call);
    assert.match(call.rules.join('\n'), /Preserve existing authorization/);
    assert.match(call.options.reviewGuidance, /Pack javascript-typescript@1.0.0/);
    assert.ok(JSON.parse(out).reviewRules.length > 0);
  }
});

test('invalid scoped configuration stops local review before model dispatch', async t => {
  const provider = fakeProvider();
  const dir = repoWithChange(t, { '.aipr.yml': 'review_rules: {version: 1, scoped: [{id: x, include: ["../**"], guideline: unsafe}]}' });
  const { code, err } = await cli(t, dir, ['review'], provider);
  assert.equal(code, 1); assert.match(err, /Invalid review rules/); assert.equal(provider.calls.length, 0);
});

test('delegate diff narrows to the requested paths', async t => {
  const dir = repoWithChange(t, { 'other.js': 'other\n' });
  const { out } = await cli(t, dir, ['delegate', 'diff', '--', 'other.js']);
  assert.match(out, /\+other/);
  assert.doesNotMatch(out, /sum \/ count/);
});

test('delegate rules carry the repository guidelines and severity threshold', async t => {
  const dir = repoWithChange(t, { '.aipr.yml': 'min_severity: medium\nguidelines:\n  - "No console.log in src"\n' });
  const { out } = await cli(t, dir, ['delegate', 'rules']);
  assert.match(out, /- No console\.log in src/);
  assert.match(out, /Drop findings below MEDIUM/);
  assert.match(out, /PASS 2 - before answering/);
});

test('bad usage exits 2 with a message', async t => {
  const dir = makeRepo(t);
  for (const argv of [['review', '--format', 'xml'], ['review', '--timeout', '0'], ['frobnicate'], ['review', '--bogus']]) {
    const { code, err } = await cli(t, dir, argv);
    assert.equal(code, 2, argv.join(' '));
    assert.ok(err.length > 0);
  }
});

test('parseArgs reads inline values and paths after --', () => {
  assert.deepEqual(parseArgs(['review', '--commit=abc', '--', 'a.js']), { positional: ['review'], options: { commit: 'abc' }, paths: ['a.js'] });
});

test('review lists undecided findings under "Worth a look", apart from findings and risk', async t => {
  const provider = { analyzeCode: async (_diff, _rules, _context, options) => {
    options.onPossibleFindings?.([finding({ lineNumber: 1, priority: 'CRITICAL', issue: 'The nonce may be reused', confidence: 'POSSIBLE', uncertainty: 'Caller not supplied' })]);
    return [finding()];
  } };
  const { code, out } = await cli(t, repoWithChange(t), ['review'], provider);
  assert.equal(code, 0);
  assert.match(out, /\[HIGH\] app\.js:2 · BUG/);
  assert.match(out, /Worth a look \(suspected, but the code could not confirm or rule it out\):\n  \[CRITICAL\?\] app\.js:1 · BUG — The nonce may be reused\n    Why unconfirmed: Caller not supplied/);
  assert.doesNotMatch(out, /Risk: BLOCK/);
  const json = JSON.parse((await cli(t, repoWithChange(t), ['review', '--format', 'json'], provider)).out);
  assert.equal(json.findings.length, 1);
  assert.equal(json.possible[0].confidence, 'POSSIBLE');
});

test('delegated and full-project prompts carry the security checks and ask for a separate worth-a-look list', async t => {
  const dir = repoWithChange(t);
  const delegated = (await cli(t, dir, ['delegate', 'rules', 'app.js'])).out;
  assert.match(delegated, /OFTEN-MISSED SECURITY DEFECTS/);
  assert.match(delegated, /Then list WORTH A LOOK/);
  const manifest = JSON.parse((await cli(t, dir, ['scan', '--format', 'json'])).out);
  const group = (await cli(t, dir, ['scan', '--group', manifest.groups[0].id])).out;
  assert.match(group, /OFTEN-MISSED SECURITY DEFECTS/);
  assert.match(group, /Then list WORTH A LOOK/);
});

test('delegate rules --linters hands the agent linter results as leads and names tools that did not run', async t => {
  const lint = fakeLinters();
  const { code, out } = await cli(t, repoWithChange(t), ['delegate', 'rules', '--linters'], null, {}, { linterExecutor: lint.executor });
  assert.equal(code, 0, out);
  assert.match(out, /CHECKER RESULTS/); assert.match(out, /app\.js:2 .*debugger/); assert.match(out, /Not run:/);
  const off = fakeLinters();
  const plain = (await cli(t, repoWithChange(t), ['delegate', 'rules'], null, {}, { linterExecutor: off.executor })).out;
  assert.doesNotMatch(plain, /CHECKER RESULTS/); assert.equal(off.calls.length, 0);
});
