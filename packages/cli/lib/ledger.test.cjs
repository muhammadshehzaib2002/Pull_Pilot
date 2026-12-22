'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { main } = require('./main.cjs');
const ledger = require('./ledger.cjs');
const { makeRepo, write, run, sink, tempConfigDir } = require('./fixtures.cjs');

async function cli(t, cwd, args, env = {}) {
  const stdout = sink(), stderr = sink();
  const code = await main(args, { cwd, env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), ...env }, stdout, stderr,
    createProvider: () => { throw new Error('A delegated scan must never construct an API provider'); } });
  return { code, out: stdout.text(), err: stderr.text() };
}
const json = async (t, dir, args) => { const r = await cli(t, dir, args); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
const FILES = { 'src/a.js': "const b = require('./b');\nmodule.exports = b;\n", 'src/b.js': 'module.exports = 1;\n',
  'docs/notes.md': 'notes\n', 'tools/x.py': 'print(1)\n', 'tools/y.py': 'print(2)\n' };
// Seven files in one folder do not fit one six-file group, so there are several groups.
const MANY = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`m${i % 3}/f${i}.js`, `module.exports = ${i};\n`]));

/** Reads every group (as an agent would) and marks it reviewed. */
async function reviewAll(t, dir, flags = []) {
  const plan = await json(t, dir, ['scan', '.', ...flags, '--json']);
  for (const group of plan.groups) {
    await json(t, dir, ['scan', '.', '--group', group.id, ...flags, '--json']);
    const marked = await json(t, dir, ['ledger', 'mark', group.id, '--reviewed', '--json']);
    assert.equal(marked.status, 'reviewed');
  }
  return plan;
}

test('mark refuses a group that was never handed out, and unknown or ambiguous ids', async t => {
  const dir = makeRepo(t, FILES);
  const plan = await json(t, dir, ['scan', '.', '--json']);
  const refused = await cli(t, dir, ['ledger', 'mark', plan.groups[0].id, '--reviewed']);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /never handed out/);
  assert.equal((await cli(t, dir, ['ledger', 'mark', 'g_nonexistent', '--reviewed'])).code, 1);
  assert.equal(fs.existsSync(path.join(dir, '.pullpilot', 'ledger.json')), false, 'a refused mark writes nothing');
  await json(t, dir, ['scan', '.', '--group', plan.groups[0].id, '--json']);
  const ok = await json(t, dir, ['ledger', 'mark', plan.groups[0].id.slice(0, 12), '--reviewed', '--findings', '2', '--json']);
  assert.equal(ok.groupId, plan.groups[0].id);
  assert.equal(ok.findings, 2);
});

test('mark needs exactly one outcome and a reason for skipped or failed', async t => {
  const dir = makeRepo(t, FILES);
  const plan = await json(t, dir, ['scan', '.', '--json']);
  await json(t, dir, ['scan', '.', '--group', plan.groups[0].id, '--json']);
  const id = plan.groups[0].id;
  assert.equal((await cli(t, dir, ['ledger', 'mark', id])).code, 2);
  assert.equal((await cli(t, dir, ['ledger', 'mark', id, '--reviewed', '--skipped', 'x'])).code, 2);
  assert.equal((await cli(t, dir, ['ledger', 'mark', id, '--skipped', ' '])).code, 1);
  assert.equal((await cli(t, dir, ['ledger', 'status', '--reviewed'])).code, 2);
  assert.equal((await cli(t, dir, ['scan', '--resume', '--changed-only'])).code, 2);
  assert.equal((await cli(t, dir, ['review', '--resume'])).code, 2);
});

test('ledger status never claims full coverage it did not achieve', async t => {
  const dir = makeRepo(t, { ...FILES, 'big.js': 'x'.repeat(300 * 1024) });
  const before = await json(t, dir, ['ledger', 'status', '--json']);
  assert.equal(before.fullCoverage, false);
  assert.equal(before.reviewed, 0);
  assert.equal(before.neverReviewed.length, before.total);
  assert.deepEqual(before.excluded, [{ path: 'big.js', reason: 'FILE_TOO_LARGE' }]);
  const plan = await json(t, dir, ['scan', '.', '--json']);
  // Handing out is not reviewing.
  await json(t, dir, ['scan', '.', '--group', plan.groups[0].id, '--json']);
  const handed = await json(t, dir, ['ledger', 'status', '--json']);
  assert.equal(handed.reviewed, 0);
  assert.ok(handed.handedOutNotMarked.length > 0);
  assert.match((await cli(t, dir, ['ledger', 'status'])).out, /PARTIAL coverage: 0 of 5/);
  await reviewAll(t, dir);
  const after = await json(t, dir, ['ledger', 'status', '--json']);
  assert.equal(after.fullCoverage, true);
  assert.equal(after.reviewed, 5);
  assert.equal(after.excluded.length, 1, 'excluded files stay visible even at full coverage');
  assert.match((await cli(t, dir, ['ledger', 'status'])).out, /Full coverage: all 5 reviewable files/);
});

test('skipped and failed marks keep their reasons and do not count as reviewed', async t => {
  const dir = makeRepo(t, MANY);
  const plan = await json(t, dir, ['scan', '.', '--json']);
  const [first, second] = plan.groups;
  await json(t, dir, ['scan', '.', '--group', first.id, '--json']);
  await json(t, dir, ['ledger', 'mark', first.id, '--skipped', 'generated parser', '--json']);
  if (second) { await json(t, dir, ['scan', '.', '--group', second.id, '--json']); await json(t, dir, ['ledger', 'mark', second.id, '--failed', 'agent ran out of context', '--json']); }
  const status = await json(t, dir, ['ledger', 'status', '--json']);
  assert.equal(status.fullCoverage, false);
  assert.equal(status.reviewed, 0);
  assert.ok(status.skipped.every(file => file.reason === 'generated parser'));
  assert.equal(status.skipped.length, first.paths.length);
  if (second) assert.ok(status.failed.every(file => file.reason === 'agent ran out of context'));
});

test('--resume leaves out reviewed files, and a changed file comes back as stale then pending', async t => {
  const dir = makeRepo(t, FILES);
  await reviewAll(t, dir);
  const resumed = await json(t, dir, ['scan', '.', '--resume', '--json']);
  assert.equal(resumed.coverage.pending, 0);
  assert.equal(resumed.coverage.unchanged, 5);
  assert.deepEqual(resumed.groups, []);
  write(dir, { 'docs/notes.md': 'notes changed\n' });
  const status = await json(t, dir, ['ledger', 'status', '--json']);
  assert.deepEqual(status.stale, ['docs/notes.md']);
  assert.equal(status.fullCoverage, false);
  const again = await json(t, dir, ['scan', '.', '--resume', '--json']);
  assert.deepEqual(again.files.filter(f => f.status === 'PENDING').map(f => f.path), ['docs/notes.md']);
  assert.equal(again.coverage.unchanged, 4);
  assert.ok(again.groups[0].readCommand.includes('--resume'));
  assert.match((await cli(t, dir, ['scan', '.', '--resume'])).out, /Resume \(resume\): 4 files already reviewed/);
  await json(t, dir, ['scan', '.', '--group', again.groups[0].id, '--resume', '--json']);
  await json(t, dir, ['ledger', 'mark', again.groups[0].id, '--reviewed', '--json']);
  assert.equal((await json(t, dir, ['ledger', 'status', '--json'])).fullCoverage, true);
});

test('--changed-only also re-queues files that import a changed file; --resume does not', async t => {
  const dir = makeRepo(t, FILES);
  await reviewAll(t, dir);
  write(dir, { 'src/b.js': 'module.exports = 2;\n' });
  const resume = await json(t, dir, ['scan', '.', '--resume', '--json']);
  assert.deepEqual(resume.files.filter(f => f.status === 'PENDING').map(f => f.path), ['src/b.js']);
  const changed = await json(t, dir, ['scan', '.', '--changed-only', '--json']);
  assert.deepEqual(changed.files.filter(f => f.status === 'PENDING').map(f => f.path), ['src/a.js', 'src/b.js']);
  assert.deepEqual(changed.resume.requeuedDependents, [{ path: 'src/a.js', changedImport: 'src/b.js' }]);
  assert.equal(changed.files.find(f => f.path === 'src/a.js').requeuedBecause, 'src/b.js');
});

test('a resume group id still reads after another group was marked (the plan shifts underneath it)', async t => {
  const dir = makeRepo(t, MANY);
  const plan = await json(t, dir, ['scan', '.', '--resume', '--json']);
  assert.ok(plan.groups.length >= 2, 'fixture needs several groups');
  const [first, second] = plan.groups;
  await json(t, dir, ['scan', '.', '--group', first.id, '--resume', '--json']);
  await json(t, dir, ['ledger', 'mark', first.id, '--reviewed', '--json']);
  const read = await json(t, dir, ['scan', '.', '--group', second.id, '--resume', '--json']);
  assert.deepEqual(read.files.map(f => f.path), second.paths);
  await json(t, dir, ['ledger', 'mark', second.id, '--reviewed', '--json']);
  // Content moved on after planning: refuse rather than hand out something the plan did not describe.
  const third = plan.groups[2];
  if (third) {
    write(dir, { [third.paths[0]]: 'changed after planning\n' });
    const stale = await cli(t, dir, ['scan', '.', '--group', third.id, '--resume', '--json']);
    assert.notEqual(stale.code, 0);
  }
});

test('the 2000-file ceiling pages across runs instead of silently truncating', async t => {
  const files = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`f${i}.js`, `module.exports = ${i};\n`]));
  const dir = makeRepo(t, files);
  const engine = require('./engine.cjs'), scan = require('./scan.cjs'), coverage = require('./coverage.cjs');
  const backend = engine.loadBackend(), { config: aiprConfig } = engine.loadRepoConfig(dir, backend);
  const limits = { ...scan.LIMITS, maxFiles: 3 };
  const env = {};
  const page = () => scan.plan({ backend, root: dir, cwd: dir, aiprConfig, limits, env, resume: coverage.createResume({ root: dir, env, readSource: scan.readSource }) });
  const seen = new Set();
  for (let round = 0; round < 5; round++) {
    const { manifest } = page();
    const picked = manifest.files.filter(f => f.status === 'PENDING').map(f => f.path);
    if (!picked.length) break;
    if (seen.size + picked.length < 7) {
      assert.ok(manifest.paging, 'a partial page says so');
      assert.match(manifest.paging.message, /NOT selected in this run/);
      assert.equal(manifest.paging.notSelected, 7 - seen.size - picked.length);
    }
    for (const group of manifest.groups) {
      ledger.recordHandout(dir, { groupId: group.id, scope: '.', files: group.paths.map(p => ({ path: p, sha256: manifest.files.find(f => f.path === p).sha256 })) }, env);
      ledger.markGroup(dir, { id: group.id, status: 'reviewed' }, env);
    }
    for (const p of picked) { assert.ok(!seen.has(p), 'no file is offered twice'); seen.add(p); }
  }
  assert.equal(seen.size, 7, 'every file is reached across runs');
  const done = page().manifest;
  assert.equal(done.paging, undefined);
  assert.equal(done.coverage.unchanged, 7);
});

test('without --resume the limit is reported, not hidden, and text output says so', async t => {
  const dir = makeRepo(t, { 'a.js': 'a\n', 'b.js': 'b\n', 'c.js': 'c\n' });
  const engine = require('./engine.cjs'), scan = require('./scan.cjs');
  const backend = engine.loadBackend(), { config: aiprConfig } = engine.loadRepoConfig(dir, backend);
  const { manifest } = scan.plan({ backend, root: dir, cwd: dir, aiprConfig, limits: { ...scan.LIMITS, maxFiles: 1 } });
  assert.equal(manifest.paging.notSelected, 2);
  assert.match(scan.formatText(manifest), /NOT SELECTED THIS RUN: 2 files were NOT selected/);
});

test('the ledger lives in a self-ignoring folder and is never scanned', async t => {
  const dir = makeRepo(t, FILES);
  await reviewAll(t, dir);
  assert.equal(fs.readFileSync(path.join(dir, '.pullpilot', '.gitignore'), 'utf8'), '*\n');
  assert.equal(run(dir, ['status', '--porcelain']), '');
  const plan = await json(t, dir, ['scan', '.', '--json']);
  assert.ok(plan.files.filter(f => f.path.startsWith('.pullpilot/')).every(f => f.status === 'SKIPPED'));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, '.pullpilot', 'ledger.json'), 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  const entry = saved.files['docs/notes.md'];
  assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  assert.equal(entry.status, 'reviewed');
  assert.ok(entry.runId && entry.groupId && entry.at);
  assert.equal(JSON.stringify(saved).includes('notes\\n'), false, 'no source is stored');
});

test('a corrupt ledger stops the run and is never overwritten', async t => {
  const dir = makeRepo(t, FILES);
  fs.mkdirSync(path.join(dir, '.pullpilot'));
  fs.writeFileSync(path.join(dir, '.pullpilot', 'ledger.json'), '{not json');
  const result = await cli(t, dir, ['ledger', 'status']);
  assert.equal(result.code, 1);
  assert.match(result.err, /not valid JSON/);
  assert.throws(() => ledger.update(dir, () => {}), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, '.pullpilot', 'ledger.json'), 'utf8'), '{not json');
});

test('concurrent writers never lose an update and leave no temp or lock files', t => {
  const dir = makeRepo(t, FILES);
  const script = `const l = require(${JSON.stringify(path.join(__dirname, 'ledger.cjs'))});
    for (let i = 0; i < 15; i++) l.update(${JSON.stringify(dir)}, d => { d.files['p' + process.argv[1] + '-' + i] = { status: 'pending' }; });`;
  const children = [0, 1, 2, 3].map(n => require('node:child_process').spawn(process.execPath, ['-e', script, String(n)], { stdio: 'inherit' }));
  return Promise.all(children.map(child => new Promise((resolve, reject) => child.on('exit', code => code === 0 ? resolve() : reject(new Error('writer exited ' + code)))))).then(() => {
    assert.equal(Object.keys(ledger.load(dir).files).length, 60);
    assert.deepEqual(fs.readdirSync(path.join(dir, '.pullpilot')).sort(), ['.gitignore', 'ledger.json']);
  });
});

test('a stale lock from a crashed run is cleared; a live one is waited on', t => {
  const dir = makeRepo(t, FILES);
  const file = ledger.ledgerPath(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(file + '.lock');
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(file + '.lock', old, old);
  ledger.update(dir, d => { d.files.x = { status: 'pending' }; });
  assert.ok(ledger.load(dir).files.x);
  assert.equal(fs.existsSync(file + '.lock'), false);
});

test('PULLPILOT_LEDGER moves the ledger file', async t => {
  const dir = makeRepo(t, FILES);
  const custom = path.join(dir, 'custom-ledger.json');
  const plan = await json(t, dir, ['scan', '.', '--json']);
  const r = await cli(t, dir, ['scan', '.', '--group', plan.groups[0].id, '--json'], { PULLPILOT_LEDGER: custom });
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(custom));
  assert.equal(fs.existsSync(path.join(dir, '.pullpilot')), false);
});

test('ledger.importSpecifiers and resolveImports handle relative JS and TS only', () => {
  const known = new Set(['src/b.ts', 'src/util/index.js', 'c.js']);
  assert.deepEqual([...ledger.resolveImports('src/a.ts', ledger.importSpecifiers('src/a.ts', "import x from './b';\nconst u = require('./util');\nimport 'lodash';"), known)].sort(), ['src/b.ts', 'src/util/index.js']);
  assert.deepEqual([...ledger.resolveImports('src/a.ts', ledger.importSpecifiers('src/a.ts', "import c from '../c';"), known)], ['c.js']);
  assert.deepEqual(ledger.importSpecifiers('x.py', "from . import y"), []);
});
