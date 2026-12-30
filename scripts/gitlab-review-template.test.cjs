'use strict';
// Run the YAML script and real CLI with fake installation/model transports.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const { parseDocument } = require('node:module').createRequire(path.join(root, 'apps/backend/package.json'))('yaml');
const { makeRepo, run, write, commitAll } = require('../packages/cli/lib/fixtures.cjs');
const doc = parseDocument(fs.readFileSync(path.join(root, 'examples/gitlab/pullpilot-review.yml'), 'utf8'));
assert.deepEqual(doc.errors, []);
const job = doc.toJS()['pullpilot-review'];
const bash = process.platform === 'win32'
  ? path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : 'bash';
function admitted(vars) {
  const rule = job.rules.find(r => !r.if || r.if.split(' && ').every(term => {
    let m;
    if ((m = term.match(/^\$(\w+) == "([^"]*)"$/))) return vars[m[1]] === m[2];
    if ((m = term.match(/^\$(\w+) == \$(\w+)$/))) return vars[m[1]] === vars[m[2]];
    throw Error('Unsupported template rule: ' + term);
  }));
  return Boolean(rule && rule.when !== 'never');
}
function fixture(t, merged = false) {
  const repo = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  const base = run(repo, ['rev-parse', 'HEAD']);
  run(repo, ['checkout', '-q', '-b', 'feature']);
  write(repo, { 'app.js': 'module.exports = 2;\n', '.aipr.yml': 'guidelines:\n  - Preserve the source-branch contract\n' });
  const head = commitAll(repo, 'source change');
  let pipelineHead = head;
  if (merged) {
    run(repo, ['checkout', '-q', 'main']);
    write(repo, { 'target-only.js': 'module.exports = "target change";\n' });
    commitAll(repo, 'target change'); run(repo, ['checkout', '-q', 'feature']);
    run(repo, ['merge', '-q', '--no-edit', 'main']); pipelineHead = run(repo, ['rev-parse', 'HEAD']);
  }
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-ci-stubs-')));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const trace = path.join(scratch, 'model.json'), installer = path.join(scratch, 'install.cjs'), cli = path.join(scratch, 'cli.cjs');
  fs.writeFileSync(installer, `require('fs').writeFileSync(${JSON.stringify(path.join(scratch, 'install.json'))}, JSON.stringify(process.argv.slice(2)));`);
  fs.writeFileSync(cli, `
const fs = require('node:fs');
const { main } = require(${JSON.stringify(path.join(root, 'packages/cli/lib/main.cjs'))});
const calls = [];
main(process.argv.slice(2), { cwd: process.cwd(), stdout: process.stdout, stderr: process.stderr,
  env: { ...process.env, PULLPILOT_BACKEND_DIST: ${JSON.stringify(path.join(root, 'apps/backend/dist'))} },
  createProvider: () => ({ analyzeCode: async (diff, rules, _context, options) => {
    options?.investigation?.onComplete({ version: 1, status: 'COMPLETE', requests: 1, toolCalls: 0, reasons: [] });
    calls.push({ diff, rules }); fs.writeFileSync(${JSON.stringify(trace)}, JSON.stringify(calls));
    if (process.env.CI_STUB_FAILURE === 'true') throw Error('Fixture provider failure');
    return [{ filePath: 'app.js', lineNumber: 1, agentType: 'BUG', priority: 'HIGH',
      issue: 'Fixture finding for the downloadable report', suggestion: 'Fixture advice' }];
  } }),
}).then(code => { process.exitCode = code; });
`);
  const scriptPath = path.join(scratch, 'review.sh');
  fs.writeFileSync(scriptPath, ['npm() { node "$CI_STUB_INSTALL" "$@"; }', 'pullpilot() { node "$CI_STUB_CLI" "$@"; }', ...job.script].join('\n'));
  const env = { ...process.env, ...job.variables, CI_PIPELINE_SOURCE: 'merge_request_event', CI_PROJECT_ID: '10',
    CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '10', CI_MERGE_REQUEST_TARGET_PROJECT_ID: '10', CI_PROJECT_DIR: repo.replaceAll('\\', '/'),
    CI_MERGE_REQUEST_DIFF_BASE_SHA: base, CI_COMMIT_SHA: pipelineHead, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: '',
    CI_MERGE_REQUEST_EVENT_TYPE: 'detached', PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'fixture-not-a-real-key', CI_STUB_FAILURE: '',
    CI_STUB_INSTALL: installer.replaceAll('\\', '/'), CI_STUB_CLI: cli.replaceAll('\\', '/') };
  return { repo, base, head, pipelineHead, scratch, trace, execute: overrides => spawnSync(bash,
    ['--noprofile', '--norc', scriptPath.replaceAll('\\', '/')], { cwd: repo, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 30000 }) };
}
const report = f => JSON.parse(fs.readFileSync(path.join(f.repo, '.pullpilot-review/report.json'), 'utf8'));
test('only same-project MRs are admitted; report artifacts are restricted and narrow', () => {
  const same = { CI_PIPELINE_SOURCE: 'merge_request_event', CI_PROJECT_ID: '1', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '1', CI_MERGE_REQUEST_TARGET_PROJECT_ID: '1' };
  assert.ok(admitted(same));
  for (const source of ['push', 'schedule']) assert.equal(admitted({ ...same, CI_PIPELINE_SOURCE: source }), false);
  assert.equal(admitted({ ...same, CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '2' }), false);
  assert.equal(admitted({ ...same, CI_MERGE_REQUEST_TARGET_PROJECT_ID: '2' }), false);
  assert.equal(job.variables.GIT_DEPTH, '0'); assert.equal(job.artifacts.access, 'developer'); assert.equal(job.artifacts.when, 'always');
  assert.deepEqual(job.artifacts.paths, ['.pullpilot-review/report.md', '.pullpilot-review/report.json']);
  assert.deepEqual(job.before_script, []); assert.deepEqual(job.after_script, []); assert.deepEqual(job.dependencies, []);
});
test('detached MR saves real CLI reports and succeeds with findings', t => {
  const f = fixture(t), result = f.execute(); assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(report(f).target.from, f.base); assert.equal(report(f).target.to, f.head);
  assert.equal(report(f).findings[0].issue, 'Fixture finding for the downloadable report');
  assert.match(fs.readFileSync(path.join(f.repo, '.pullpilot-review/report.md'), 'utf8'), /Fixture finding/);
  assert.doesNotMatch(result.stdout, /Fixture finding|fixture-not-a-real-key|module.exports/);
  assert.ok(JSON.parse(fs.readFileSync(f.trace, 'utf8')).some(c => c.rules.includes('Preserve the source-branch contract')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.scratch, 'install.json'), 'utf8')), ['install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', 'pullpilot@1.3.0']);
});
for (const event of ['merged_result', 'merge_train']) test(event + ' reviews source head and excludes target-only changes', t => {
  const f = fixture(t, true); assert.notEqual(f.pipelineHead, f.head);
  const result = f.execute({ CI_MERGE_REQUEST_EVENT_TYPE: event, CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: f.head });
  assert.equal(result.status, 0, result.stderr || result.error?.message); assert.equal(run(f.repo, ['rev-parse', 'HEAD']), f.head);
  assert.equal(report(f).target.to, f.head);
  for (const c of JSON.parse(fs.readFileSync(f.trace, 'utf8'))) assert.doesNotMatch(c.diff, /target-only/);
});
test('provider failure fails the job but preserves an incomplete report', t => {
  const f = fixture(t), result = f.execute({ CI_STUB_FAILURE: 'true' }); assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.ok(report(f).failures.length > 0); assert.match(fs.readFileSync(path.join(f.repo, '.pullpilot-review/report.md'), 'utf8'), /incomplete/);
});
test('Ollama can produce reports without a cloud API key using the fake transport', t => {
  const f = fixture(t), result = f.execute({ PULLPILOT_PROVIDER: 'ollama', PULLPILOT_API_KEY: '', PULLPILOT_OLLAMA_URL: 'http://127.0.0.1:11434/v1' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(report(f).provider, 'OLLAMA');
});
test('an unrelated diff base stops before installation or model work', t => {
  const f = fixture(t);
  run(f.repo, ['checkout', '-q', '--orphan', 'unrelated']);
  write(f.repo, { 'unrelated.txt': 'different history\n' });
  const unrelated = commitAll(f.repo, 'unrelated base');
  run(f.repo, ['checkout', '-q', '--detach', f.head]);
  const result = f.execute({ CI_MERGE_REQUEST_DIFF_BASE_SHA: unrelated });
  assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.equal(fs.existsSync(f.trace), false); assert.equal(fs.existsSync(path.join(f.scratch, 'install.json')), false);
});
for (const [name, override] of [
  ['missing key', { PULLPILOT_API_KEY: '' }], ['fork in parent project', { CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '99' }],
  ['fork in source project', { CI_MERGE_REQUEST_TARGET_PROJECT_ID: '99' }], ['missing diff base', { CI_MERGE_REQUEST_DIFF_BASE_SHA: '' }],
  ['unknown commit', { CI_MERGE_REQUEST_DIFF_BASE_SHA: 'a'.repeat(40) }],
  ['merged result without source head', { CI_MERGE_REQUEST_EVENT_TYPE: 'merged_result' }], ['invalid SHA', { CI_MERGE_REQUEST_DIFF_BASE_SHA: '--help' }],
]) test(name + ' stops before installation or model work', t => {
  const f = fixture(t), result = f.execute(override); assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.equal(fs.existsSync(f.trace), false); assert.equal(fs.existsSync(path.join(f.scratch, 'install.json')), false);
});
