'use strict';

// Real sandbox runs use tiny node:test files; the model is always a fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const prove = require('./prove.cjs');
const { formatText, formatMarkdown, formatJson } = require('./format.cjs');
const { parseArgs, main } = require('./main.cjs');

const SOURCE = 'exports.add = (a, b) => a - b;\n';
const finding = { priority: 'HIGH', filePath: 'src/add.js', lineNumber: 1, agentType: 'LOGIC', issue: 'add subtracts instead of adding' };
const reader = (files = { 'src/add.js': SOURCE }) => async p => files[p] ?? null;
const draft = content => async () => ({ content, notes: 'asserts 1 + 2 === 3' });
const run = (extra = {}) => prove.proveFinding({ finding, readFile: reader(), generate: draft("const t = require('node:test'); const assert = require('node:assert/strict');\nt('adds', () => { assert.equal(require('./add.js').add(1, 2), 3); });\n"), allowNoIsolation: true, ...extra });

test('a test that fails as predicted marks the finding verified and keeps test and output', async () => {
  const proof = await run();
  assert.equal(proof.verdict, 'VERIFIED', proof.output);
  assert.equal(proof.framework, 'node:test');
  assert.match(proof.output, /3|assert/i);
  assert.match(proof.test, /add\(1, 2\), 3/);
  assert.equal(proof.testPath, 'src/pp_proof.test.cjs');
});

test('a passing test refutes the finding', async () => {
  const proof = await run({ readFile: reader({ 'src/add.js': 'exports.add = (a, b) => a + b;\n' }) });
  assert.equal(proof.verdict, 'REFUTED', proof.output);
});

test('a broken test (syntax or missing module) is unverifiable, never verified', async () => {
  const syntax = await run({ generate: draft('this is not javascript ((\n') });
  assert.equal(syntax.verdict, 'UNVERIFIABLE');
  const missing = await run({ generate: draft("require('./nope.js');\n") });
  assert.equal(missing.verdict, 'UNVERIFIABLE');
  const crash = await run({ generate: draft("const t = require('node:test'); t('x', () => { throw new RangeError('boom'); });\n") });
  assert.equal(crash.verdict, 'UNVERIFIABLE');
});

test('the model declining, returning junk, or a missing file is unverifiable with a reason', async () => {
  assert.match((await run({ generate: async () => ({ insufficient: true, reason: 'needs a database' }) })).reason, /needs a database/);
  assert.equal((await run({ generate: async () => 'nonsense' })).verdict, 'UNVERIFIABLE');
  assert.equal((await run({ generate: async () => { throw new Error('provider down'); } })).verdict, 'UNVERIFIABLE');
  assert.match((await run({ readFile: reader({}) })).reason, /could not be read/);
  assert.match((await prove.proveFinding({ finding: { ...finding, filePath: '../etc/passwd' }, readFile: reader(), generate: draft('x') })).reason, /safe file path/);
  assert.match((await prove.proveFinding({ finding: { ...finding, filePath: 'notes.txt' }, readFile: reader({ 'notes.txt': 'x' }), generate: draft('x') })).reason, /No supported test runner/);
});

test('an infinite loop is killed at the timeout and an output flood is capped', async () => {
  const hang = await run({ timeoutMs: 600, generate: draft('while (true) {}\n') });
  assert.equal(hang.verdict, 'UNVERIFIABLE');
  assert.match(hang.reason, /time limit/);
  const flood = await run({ generate: draft("console.log('x'.repeat(200000)); throw new Error('AssertionError');\n") });
  assert.ok(flood.output.length <= prove.LIMITS.outputBytes);
  assert.equal(flood.outputTruncated, true);
});

test('the test sees a scrubbed environment and never the user tree', async () => {
  process.env.PP_PROOF_SECRET_VALUE = 'leak-me';
  test.after(() => { delete process.env.PP_PROOF_SECRET_VALUE; });
  const proof = await run({ generate: draft(`const t = require('node:test'); const assert = require('node:assert/strict');
t('env', () => { assert.equal(process.env.PP_PROOF_SECRET_VALUE, undefined); assert.ok(process.cwd().includes('pullpilot-proof-')); assert.ok(!process.env.HOME.includes('${os.homedir().replace(/\\/g, '\\\\')}/') || process.env.HOME.includes('pullpilot-proof-')); });\n`) });
  delete process.env.PP_PROOF_SECRET_VALUE;
  assert.equal(proof.verdict, 'REFUTED', proof.output);
});

test('the temporary copy is removed afterwards and nothing is written to the project', async () => {
  const before = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('pullpilot-proof-'));
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-root-'));
  test.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
  await run({ tmpRoot });
  assert.deepEqual(fs.readdirSync(tmpRoot), []);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('pullpilot-proof-')), before);
});

test('without OS network isolation nothing runs unless the user allows it', async () => {
  let executed = false;
  const proof = await run({ allowNoIsolation: false, isolate: () => null, exec: async () => { executed = true; return {}; } });
  assert.equal(proof.verdict, 'UNVERIFIABLE');
  assert.match(proof.reason, /--prove-allow-no-isolation/);
  assert.equal(executed, false);
});

test('isolation wrappers deny the network on macOS and Linux and report none elsewhere', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-iso-'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mac = prove.isolateCommand(['node', 'x'], dir, { platform: 'darwin', has: () => true });
  assert.equal(mac.kind, 'sandbox-exec');
  assert.match(mac.command[2], /deny network\*/);
  assert.deepEqual(prove.isolateCommand(['node', 'x'], dir, { platform: 'linux', has: () => true }).command.slice(0, 3), ['unshare', '-n', '-r']);
  assert.equal(prove.isolateCommand(['node', 'x'], dir, { platform: 'win32', has: () => true }), null);
});

test('sandbox-exec really blocks outbound connections and writes outside the copy', { skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec') }, async () => {
  const outside = path.join(os.homedir(), `.pp-proof-should-not-exist-${process.pid}`);
  test.after(() => fs.rmSync(outside, { force: true }));
  const proof = await run({ allowNoIsolation: false, generate: draft(`const t = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs');
t('blocked', async () => {
  assert.throws(() => fs.writeFileSync(${JSON.stringify(outside)}, 'x'));
  const code = await new Promise(r => require('node:net').connect(443, '1.1.1.1').on('error', e => r(e.code)).on('connect', () => r('connected')));
  assert.notEqual(code, 'connected');
});\n`) });
  assert.equal(proof.isolation, 'sandbox-exec');
  assert.equal(proof.verdict, 'REFUTED', proof.output);
  assert.equal(fs.existsSync(outside), false);
});

test('runner choice follows the file type and manifests', () => {
  assert.equal(prove.planRunner('a/b.py', {}).framework, 'python');
  assert.equal(prove.planRunner('a/b.py', { 'pyproject.toml': '[tool.pytest.ini_options]' }).framework, 'pytest');
  assert.equal(prove.planRunner('a/b.go', {}).framework, 'go test');
  assert.equal(prove.planRunner('a/b.ts', {}), null);
  assert.equal(prove.planRunner('a/b.ts', { 'package.json': '{"devDependencies":{"vitest":"1"}}' }).framework, 'vitest');
  assert.equal(prove.planRunner('a/b.js', { 'package.json': '{"devDependencies":{"jest":"1"}}' }).framework, 'jest');
  assert.equal(prove.planRunner('a/b.rs', {}), null);
});

test('judge separates failed assertions from crashes', () => {
  assert.equal(prove.judge({ exitCode: 1, output: 'AssertionError [ERR_ASSERTION]: 1 !== 3' }).verdict, 'VERIFIED');
  assert.equal(prove.judge({ exitCode: 1, output: '--- FAIL: TestAdd (0.00s)' }).verdict, 'VERIFIED');
  assert.equal(prove.judge({ exitCode: 1, output: 'ModuleNotFoundError: No module named x' }).verdict, 'UNVERIFIABLE');
  assert.equal(prove.judge({ exitCode: 0, output: '' }).verdict, 'REFUTED');
  assert.equal(prove.judge({ exitCode: null, spawnError: 'ENOENT', output: '' }).verdict, 'UNVERIFIABLE');
});

function resultWith(verdicts) {
  return { findings: verdicts.map((v, i) => ({ ...finding, lineNumber: i + 1, issue: `issue ${i}`, _v: v })), possible: [], failures: [], includedFiles: ['src/add.js'], ignoredFiles: [] };
}
async function proveWith(policy, verdicts, extra = {}) {
  const result = resultWith(verdicts);
  const order = [...verdicts];
  await prove.proveFindings({ result, policy, readFile: reader(), allowNoIsolation: true, ...extra,
    generate: async () => ({ content: order.shift() === 'V' ? "const t=require('node:test');t('f',()=>{require('node:assert').equal(1,2)});\n" : "const t=require('node:test');t('p',()=>{});\n" }) });
  return result;
}

test('policy flag keeps everything, hide-refuted drops refuted, only-proven keeps only verified', async () => {
  const flag = await proveWith('flag', ['V', 'P']);
  assert.equal(flag.findings.length, 2);
  assert.deepEqual([flag.proof.VERIFIED, flag.proof.REFUTED, flag.proof.hidden], [1, 1, 0]);
  const hideRefuted = await proveWith('hide-refuted', ['V', 'P']);
  assert.deepEqual(hideRefuted.findings.map(f => f.proof.verdict), ['VERIFIED']);
  assert.equal(hideRefuted.proof.hidden, 1);
  assert.equal(hideRefuted.proof.hiddenFindings[0].verdict, 'REFUTED');
});

test('only-proven also hides unverifiable findings, and --prove-max leaves the rest flagged untested', async () => {
  const result = resultWith(['V', 'V', 'V']);
  let n = 0;
  await prove.proveFindings({ result, policy: 'only-proven', max: 2, readFile: reader(), allowNoIsolation: true,
    generate: async () => (++n === 1 ? { content: "const t=require('node:test');t('f',()=>{require('node:assert').equal(1,2)});\n" } : { insufficient: true, reason: 'no' }) });
  assert.equal(result.findings.length, 1);
  assert.equal(result.proof.hidden, 2);
  assert.equal(result.proof.UNVERIFIABLE, 2);
  assert.throws(() => prove.normalizePolicy('nope'), /--prove-policy/);
  assert.equal(prove.normalizePolicy(undefined), 'flag');
});

test('text, markdown and JSON output carry the proof, and are unchanged without it', async () => {
  const result = await proveWith('flag', ['V', 'P']);
  const payload = { collected: { mode: 'workspace' }, result, provider: 'FAKE', model: 'm', rulesFile: null };
  const text = formatText(payload);
  assert.match(text, /Proof: proven by a failing test/);
  assert.match(text, /Proof: refuted: the test passed/);
  assert.match(text, /^Proof: 1 proven, 1 refuted, 0 could not be tested \(policy flag\)/m);
  const md = formatMarkdown(payload);
  assert.match(md, /Proof: proven by a failing test/);
  assert.match(md, /Test:/);
  const json = JSON.parse(formatJson(payload));
  assert.equal(json.findings[0].proof.verdict, 'VERIFIED');
  assert.equal(json.proof.policy, 'flag');
  const plain = { ...payload, result: resultWith(['V']) };
  assert.doesNotMatch(formatText(plain), /Proof:/);
});

test('CLI flags parse, validate and apply only to review', async () => {
  const { options } = parseArgs(['review', '--prove', '--prove-policy', 'hide-refuted', '--prove-timeout=5', '--prove-max', '3', '--prove-allow-no-isolation']);
  assert.deepEqual([options.prove, options.provePolicy, options.proveTimeout, options.proveMax, options.proveNoIsolation], [true, 'hide-refuted', '5', '3', true]);
  assert.equal(parseArgs(['review', '--only-proven']).options.onlyProven, true);
  const io = () => { const out = { stdout: '', stderr: '' }; return { out, io: { cwd: process.cwd(), env: {}, stdout: { write: s => { out.stdout += s; } }, stderr: { write: s => { out.stderr += s; }, isTTY: false } } }; };
  for (const [argv, pattern] of [[['scan', '--prove'], /only to review/], [['llm', 'test', '--only-proven'], /only to review/]]) {
    const { out, io: i } = io();
    assert.equal(await main(argv, i), 2, argv.join(' '));
    assert.match(out.stderr, pattern);
  }
});

const has = bin => require('node:child_process').spawnSync('which', [bin]).status === 0;
test('Python findings run with plain asserts and are verified or refuted', { skip: !has('python3') }, async () => {
  const py = { filePath: 'pkg/calc.py', lineNumber: 1, priority: 'HIGH', issue: 'double returns x + x + 1' };
  const gen = async () => ({ content: 'import sys, os\nsys.path.insert(0, os.path.dirname(__file__))\nfrom calc import double\nassert double(2) == 4, "double(2) != 4"\n' });
  const bad = await prove.proveFinding({ finding: py, generate: gen, allowNoIsolation: true, readFile: reader({ 'pkg/calc.py': 'def double(x):\n    return x + x + 1\n' }) });
  assert.equal(bad.verdict, 'VERIFIED', bad.output);
  const good = await prove.proveFinding({ finding: py, generate: gen, allowNoIsolation: true, readFile: reader({ 'pkg/calc.py': 'def double(x):\n    return x + x\n' }) });
  assert.equal(good.verdict, 'REFUTED', good.output);
});

test('Go findings run go test in the package copy', { skip: !has('go') }, async () => {
  const goFinding = { filePath: 'calc/calc.go', lineNumber: 3, priority: 'HIGH', issue: 'Add subtracts' };
  const files = { 'calc/calc.go': 'package calc\n\nfunc Add(a, b int) int { return a - b }\n', 'go.mod': 'module example.invalid/m\n\ngo 1.20\n' };
  const proof = await prove.proveFinding({ finding: goFinding, allowNoIsolation: true, readFile: reader(files), timeoutMs: 60_000,
    generate: async () => ({ content: 'package calc\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif Add(1, 2) != 3 {\n\t\tt.Errorf("Add(1,2) = %d", Add(1, 2))\n\t}\n}\n' }) });
  assert.equal(proof.verdict, 'VERIFIED', proof.output);
});
