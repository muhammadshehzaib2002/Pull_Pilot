'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeRepo, write, commitAll, run, sink, tempConfigDir } = require('./fixtures.cjs');
const engine = require('./engine.cjs');
const git = require('./git.cjs');
const { createLocalInvestigation } = require('./investigation.cjs');
const { main } = require('./main.cjs');

function prepare(t, initial = { 'app.ts': 'export const value = 1;\n', 'caller.py': 'pay(user.id)\n' }) {
  const root = makeRepo(t, initial), backend = engine.loadBackend();
  return { root, backend, aiprConfig: backend('services/config.service.js').DEFAULT_AIPR_CONFIG };
}
test('local investigation reads exact commit content instead of the newer working tree', async t => {
  const f = prepare(t), commit = run(f.root, ['rev-parse', 'HEAD']);
  write(f.root, { 'caller.py': 'NEW_WORKTREE_CONTENT\n' });
  const tools = createLocalInvestigation({ ...f, collected: git.commitDiff(f.root, commit) }).forGroup();
  const result = await tools.execute('read_file', { path: 'caller.py', startLine: 1, endLine: 1 }, new AbortController().signal);
  assert.match(result.content, /pay\(user.id\)/); assert.doesNotMatch(result.content, /NEW_WORKTREE_CONTENT/);
});
test('workspace tools read bounded current source but stop when the working tree changes', async t => {
  const f = prepare(t); write(f.root, { 'app.ts': 'export const value = 2;\n' });
  const tools = createLocalInvestigation({ ...f, collected: git.workspaceDiff(f.root) }).forGroup();
  const result = await tools.execute('search_code', { query: 'pay', pathPrefix: 'caller.py' }, new AbortController().signal);
  assert.equal(JSON.parse(result.content).data.matches[0].line, 1);
  write(f.root, { 'caller.py': 'changed while reviewing\n' });
  await assert.rejects(() => tools.beforeTurn(), /Working tree changed/);
});

test('local broad search prioritizes the changed file over unrelated paths', async t => {
 const initial=Object.fromEntries(Array.from({length:40},(_,i)=>[`a${i}.ts`,'const unrelated = 1;\n']));
 const f=prepare(t,{...initial,'zz.ts':'export const value = 1;\n'});
 write(f.root,{'zz.ts':'export const value = verifyPayment();\n'});
 const tools=createLocalInvestigation({...f,collected:git.workspaceDiff(f.root)}).forGroup();
 const result=await tools.execute('search_code',{query:'verifyPayment'},new AbortController().signal);
 assert.equal(JSON.parse(result.content).data.matches[0].path,'zz.ts');
});
test('commit tools never read sensitive, ignored or symlinked source', async t => {
  const f = prepare(t); write(f.root, { 'secrets.json': 'PRIVATE_KEY', 'private/caller.py': 'PRIVATE_CODE' });
  commitAll(f.root, 'sensitive fixture');
  // Build a symlink entry in Git directly, including on Windows without symlink privileges.
  write(f.root, { 'link-entry': '../outside-project' });
  const linkBlob = run(f.root, ['hash-object', '-w', 'link-entry']);
  run(f.root, ['update-index', '--add', '--cacheinfo', `120000,${linkBlob},link.ts`]);
  run(f.root, ['commit', '-q', '-m', 'symlink fixture']);
  const tools = createLocalInvestigation({ ...f, aiprConfig: { ...f.aiprConfig, ignore: ['private/**'] }, collected: git.commitDiff(f.root, 'HEAD') }).forGroup();
  for (const p of ['secrets.json', 'private/caller.py', '../caller.py', 'link.ts']) {
    const result = await tools.execute('read_file', { path: p }, new AbortController().signal);
    assert.equal(result.isError, true); assert.doesNotMatch(result.content, /PRIVATE_KEY|PRIVATE_CODE/);
  }
});
test('review --investigate supplies local tools without needing a hosted backend or writing receipts', async t => {
  const f = prepare(t); write(f.root, { 'app.ts': 'export const value = 2;\n' });
  const stdout = sink(), stderr = sink(); let called = 0;
  const provider = { analyzeCode: async (_diff, _rules, _context, options) => {
    called++;
    const result = await options.investigation.execute('read_file', { path: 'caller.py' }, options.signal);
    assert.match(result.content, /pay\(user.id\)/);
    options.investigation.onComplete({ version: 1, status: 'PARTIAL', requests: 2, toolCalls: 1, reasons: ['SEARCH_PARTIAL'] });
    return [];
  } };
  const code = await main(['review', '--investigate', '--format', 'json'], { cwd: f.root, stdout, stderr,
    env: { PULLPILOT_PROVIDER: 'OLLAMA', PULLPILOT_CONFIG_DIR: tempConfigDir(t) }, createProvider: () => provider });
  assert.equal(code, 0); assert.equal(called, 1);
  const result = JSON.parse(stdout.text());
  assert.equal(result.coverage.status, 'PARTIAL');
  assert.equal(result.coverage.investigations[0].toolCalls, 1);
  assert.equal(fs.existsSync(path.join(f.root, '.pullpilot')), false);
});
test('review investigates by default; --no-investigate and a context opt-out give the single-pass review', async t => {
  const f = prepare(t); write(f.root, { 'app.ts': 'export const value = 3;\n' });
  const run = async (args, files = {}) => {
    write(f.root, files); const seen = [];
    const provider = { analyzeCode: async (_diff, _rules, _context, options) => { seen.push(Boolean(options?.investigation)); return []; } };
    const stdout = sink(), stderr = sink();
    const code = await main(['review', ...args, '--format', 'json'], { cwd: f.root, stdout, stderr,
      env: { PULLPILOT_PROVIDER: 'OLLAMA', PULLPILOT_CONFIG_DIR: tempConfigDir(t) }, createProvider: () => provider });
    return { code, seen, stderr: stderr.text() };
  };
  assert.deepEqual((await run([])).seen, [true]);
  assert.deepEqual((await run(['--no-investigate'])).seen, [false]);
  const optedOut = await run([], { '.aipr.yml': 'context:\n  enabled: false\n' });
  assert.equal(optedOut.code, 0, optedOut.stderr); assert.ok(optedOut.seen.length && optedOut.seen.every(v => v === false));
  const explicit = await run(['--investigate']);
  assert.notEqual(explicit.code, 0); assert.match(explicit.stderr, /Repository context is disabled/);
});
test('Codex/Claude agents can investigate through keyless context commands', async t => {
  const f = prepare(t);
  for (const [args, pattern] of [
    [['context', 'find', 'caller'], /caller.py/],
    [['context', 'search', 'pay', '--path', 'caller.py'], /pay\\?\(user.id\\?\)/],
    [['context', 'read', 'caller.py', '--start-line', '1', '--end-line', '1'], /"line":1/],
  ]) {
    const stdout = sink(), stderr = sink();
    const code = await main(args, { cwd: f.root, stdout, stderr, env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t) },
      createProvider: () => { throw new Error('Context must not create a provider'); } });
    assert.equal(code, 0, stderr.text()); assert.match(stdout.text(), pattern);
    assert.equal(JSON.parse(stdout.text()).partial, false);
  }
});
test('local investigation respects repository context opt-out before exposing source', async t => {
  const f = prepare(t);
  assert.throws(() => createLocalInvestigation({ ...f, collected: git.workspaceDiff(f.root),
    aiprConfig: { ...f.aiprConfig, context: { ...f.aiprConfig.context, enabled: false } } }), /Repository context is disabled/);
});
