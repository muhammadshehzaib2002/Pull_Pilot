const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { normalizeOcr, fixtureFiles, materialize } = require('./alibaba-adapter.cjs');
const { childEnvironment, cliArgs, execute, validateNativeReuse, validateVendorReuse } = require('./alibaba.cjs');
const { sha, corpusHash } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const item = require('./corpus.json').cases[0];
function output() {
  const file = { item_id: 'a', path: 'src/change.js' };
  return { status: 'complete', llm: { model: 'gemini-2.5-flash', provider: 'gemini' }, comments: [],
    summary: { comments: 0, input_tokens: 100, output_tokens: 20 },
    manifest: { schema_version: 'ocr.run-manifest/v1', operation: 'review', terminal_state: 'complete',
      coverage: { selected: [file], completed: [file], reused: [], failed: [], waived: [] } } };
}
const options = { exitCode: 0, model: 'gemini-2.5-flash', provider: 'gemini', expectedPaths: ['src/change.js'] };

test('OCR success requires complete expected-file coverage, not just exit zero or an empty answer', () => {
  assert.equal(normalizeOcr(output(), options).status, 'ok');
  for (const modify of [raw => { raw.status = 'partial'; }, raw => { raw.manifest.terminal_state = 'failed'; },
    raw => { raw.manifest.coverage.failed.push({ path: 'src/change.js' }); },
    raw => { raw.manifest.coverage.waived.push({ path: 'src/change.js' }); },
    raw => { raw.manifest.coverage.completed = []; }, raw => { raw.summary.budget_exceeded = true; },
    raw => { raw.llm.model = 'different-model'; }, raw => { raw.llm.provider = 'xai'; }, raw => { delete raw.manifest; }]) {
    const raw = output(); modify(raw); assert.equal(normalizeOcr(raw, options).status, 'error');
  }
  assert.equal(normalizeOcr(output(), { ...options, exitCode: 1 }).status, 'error');
  assert.equal(normalizeOcr(output(), { ...options, expectedBase: 'expected-commit' }).status, 'error');
});
test('OCR comments are preserved including duplicates, optional findings, unknown taxonomy and missing cache usage', () => {
  const raw = output();
  raw.comments = [0, 1].map(() => ({ path: 'src/change.js', start_line: 2, end_line: 3, content: 'exact issue', suggestion_code: 'exact remedy', category: 'other', severity: 'future' }));
  const result = normalizeOcr(raw, options);
  assert.equal(result.findings.length, 2);
  assert.deepEqual(result.findings[0].vendor, raw.comments[0]);
  assert.equal(result.findings[0].issue, 'exact issue');
  assert.equal(result.usage[0].cachedInputTokens, null);
  assert.equal(result.usage[0].cacheWriteTokens, null);
  const partial = normalizeOcr({ ...raw, status: 'partial' }, options);
  assert.equal(partial.findings.length, 2); assert.equal(partial.status, 'error');
  assert.equal(normalizeOcr({ ...output(), comments: null }, options).status, 'ok');
  assert.throws(() => normalizeOcr({ ...output(), comments: {} }, options));
  const failed = { ...output(), status: 'failed', summary: { comments: 0, total_tokens: 0, input_tokens: 0, output_tokens: 0 } };
  assert.deepEqual(normalizeOcr(failed, options).usage, []);
});
test('fixture validation prevents path traversal, Git config writes, case collisions and answer leakage', () => {
  for (const name of ['../escape', '/escape', 'C:/escape', '.git/config', 'src/../../escape', 'NUL', 'a\\b']) {
    assert.throws(() => fixtureFiles({ ...item, files: [{ ...item.files[0], path: name }] }));
  }
  assert.throws(() => fixtureFiles({ ...item, files: [item.files[0], { ...item.files[0], path: item.files[0].path.toUpperCase() }] }));
  assert.equal(fixtureFiles(item).some(file => /expectedBugs|caseId|labels.json/.test(file.path)), false);
});
test('isolated repositories contain exactly the frozen before/after source and equal behavioral contract', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-ocr-fixture-'));
  try {
    const home = path.join(temp, 'profile'); fs.mkdirSync(home); fs.writeFileSync(path.join(home, 'empty-gitconfig'), '');
    const env = childEnvironment(home, 'GEMINI', null, 'gemini-2.5-flash');
    const directory = path.join(temp, 'repo');
    const receipt = materialize(item, directory, env);
    assert.equal(receipt.inputSha256, sha(inputFor(item)));
    for (const file of item.files) {
      const before = execFileSync('git', ['show', `${receipt.baseSha}:${file.path}`], { cwd: directory, env, encoding: 'utf8', windowsHide: true });
      assert.equal(before, file.before);
      assert.equal(fs.readFileSync(path.join(directory, file.path), 'utf8'), file.after);
    }
    assert.equal(fs.readFileSync(path.join(directory, 'docs/review-contract.md'), 'utf8'), item.contract);
    assert.throws(() => materialize(item, directory, env));
  } finally {
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir())); fs.rmSync(temp, { recursive: true, force: true });
  }
});
test('child processes receive only the selected key and never inherit unrelated app credentials', () => {
  const previous = process.env.DATABASE_URL; process.env.DATABASE_URL = 'do-not-forward';
  try {
    const env = childEnvironment('/isolated/profile', 'GEMINI', 'synthetic-gemini', 'model');
    assert.equal(env.GEMINI_API_KEY, 'synthetic-gemini');
    for (const name of ['DATABASE_URL', 'GITHUB_ACCESS_TOKEN', 'OPENAI_API_KEY', 'GROK_API_KEY', 'NODE_OPTIONS']) assert.equal(env[name], undefined);
    assert.equal(env.USERPROFILE, '/isolated/profile'); assert.equal(env.OTEL_SDK_DISABLED, 'true');
  } finally { if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous; }
});
test('CLI rejects duplicate and unsupported options before paid work', () => {
  assert.equal(cliArgs(['--mode', 'prepare']).mode, 'prepare');
  assert.throws(() => cliArgs(['--mode', 'run', '--mode', 'run']));
  assert.throws(() => cliArgs(['--reuse', 'yes']));
  assert.throws(() => cliArgs(['--mode', 'unknown']));
});
test('saved native results can only be reused with identical corpus, inputs, model and implementation', () => {
  const corpus = require('./corpus.json');
  const result = { caseId: item.id, repetition: 1, inputSha256: sha(inputFor(item)), status: 'error', findings: [] };
  const run = { corpusSha256: corpusHash(corpus), provider: 'GEMINI', model: 'model', implementationSha256: 'impl', results: [result] };
  assert.equal(validateNativeReuse(run, corpus, 'GEMINI', 'model', [item], 'impl').get(item.id), result);
  assert.throws(() => validateNativeReuse(run, corpus, 'GEMINI', 'other-model', [item], 'impl'));
  assert.throws(() => validateNativeReuse(run, corpus, 'GEMINI', 'model', [item], 'changed-impl'));
  assert.throws(() => validateNativeReuse({ ...run, results: [{ ...result, inputSha256: 'wrong' }] }, corpus, 'GEMINI', 'model', [item], 'impl'));
  assert.throws(() => validateNativeReuse({ ...run, results: [result, result] }, corpus, 'GEMINI', 'model', [item], 'impl'));
});
test('vendor continuation keeps failed attempts and refuses changed configuration or source trees', () => {
  const corpus = require('./corpus.json'), pilot = require('./evaluations/alibaba-pilot-v1.json');
  const settings = { effort: 'low', timeoutMs: 120000, maxTokensBudget: 60000, concurrency: 1, filtering: 'default', nativeStrategy: 'grouped' };
  const sourcePlan = { corpusSha256: corpusHash(corpus), provider: 'GEMINI', model: 'model', executableSha256: pilot.ocrWindowsAmd64Sha256, settings };
  const result = { caseId: item.id, repetition: 1, inputSha256: sha(inputFor(item)), sourceTreesSha256: sha(fixtureFiles(item)), status: 'error', findings: [] };
  const run = { corpusSha256: corpusHash(corpus), model: 'model', results: [result] };
  assert.equal(validateVendorReuse(run, sourcePlan, corpus, 'GEMINI', 'model', [item], settings).get(item.id).status, 'error');
  assert.throws(() => validateVendorReuse(run, sourcePlan, corpus, 'GEMINI', 'model', [item], { ...settings, effort: 'high' }));
  assert.throws(() => validateVendorReuse({ ...run, results: [{ ...result, sourceTreesSha256: 'wrong' }] }, sourcePlan, corpus, 'GEMINI', 'model', [item], settings));
});
test('process timeout records failure and stops the owned child without a shell', async () => {
  const result = await execute(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], {}, 100);
  assert.equal(result.error, 'process-timeout'); assert.notEqual(result.exitCode, 0);
});
