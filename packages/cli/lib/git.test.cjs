'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const git = require('./git.cjs');
const { makeRepo, run, write, commitAll } = require('./fixtures.cjs');

test('workspace diff includes staged, unstaged and untracked files', t => {
  const dir = makeRepo(t, { 'a.js': 'one\n', 'b.js': 'two\n' });
  write(dir, { 'a.js': 'one changed\n', 'b.js': 'two changed\n', 'new.js': 'brand new\n' });
  run(dir, ['add', 'b.js']);
  const { mode, diff } = git.workspaceDiff(dir);
  assert.equal(mode, 'workspace');
  assert.match(diff, /\+one changed/);
  assert.match(diff, /\+two changed/);
  assert.match(diff, /new file mode[\s\S]*\+brand new/);
});

test('workspace diff respects .gitignore for untracked files', t => {
  const dir = makeRepo(t, { '.gitignore': 'secret.env\n' });
  write(dir, { 'secret.env': 'TOKEN=x\n', 'kept.js': 'x\n' });
  const { diff } = git.workspaceDiff(dir);
  assert.doesNotMatch(diff, /secret\.env/);
  assert.match(diff, /kept\.js/);
});

test('workspace diff works before the first commit', t => {
  const dir = makeRepo(t, {});
  write(dir, { 'first.js': 'hello\n' });
  run(dir, ['add', 'first.js']);
  const { base, diff } = git.workspaceDiff(dir);
  assert.equal(base, git.EMPTY_TREE);
  assert.match(diff, /\+hello/);
});

test('commit diff shows only that commit', t => {
  const dir = makeRepo(t, { 'a.js': 'v1\n' });
  write(dir, { 'a.js': 'v2\n' });
  const sha = commitAll(dir, 'second');
  write(dir, { 'a.js': 'v3\n' });
  commitAll(dir, 'third');
  const { mode, commit, diff } = git.commitDiff(dir, sha);
  assert.equal(mode, 'commit');
  assert.equal(commit, sha);
  assert.match(diff, /\+v2/);
  assert.doesNotMatch(diff, /v3/);
});

test('range diff starts at the merge base, like a pull request', t => {
  const dir = makeRepo(t, { 'a.js': 'base\n' });
  run(dir, ['checkout', '-q', '-b', 'feature']);
  write(dir, { 'feature.js': 'feature work\n' });
  commitAll(dir, 'feature');
  run(dir, ['checkout', '-q', 'main']);
  write(dir, { 'main-only.js': 'later on main\n' });
  commitAll(dir, 'main moves on');
  const { mode, diff } = git.rangeDiff(dir, 'main', 'feature');
  assert.equal(mode, 'range');
  assert.match(diff, /feature work/);
  assert.doesNotMatch(diff, /later on main/);
});

test('refs that look like options are refused', t => {
  const dir = makeRepo(t);
  for (const ref of ['--output=/tmp/x', '-p', '']) assert.throws(() => git.resolveCommit(dir, ref), git.GitError);
});

test('unknown refs give a plain message', t => {
  const dir = makeRepo(t);
  assert.throws(() => git.commitDiff(dir, 'no-such-branch'), /Unknown commit or branch: no-such-branch/);
});

test('collectDiff rejects mixed or half-given targets', t => {
  const dir = makeRepo(t);
  assert.throws(() => git.collectDiff(dir, { commit: 'HEAD', from: 'main' }), /either --commit or --from\/--to/);
  assert.throws(() => git.collectDiff(dir, { from: 'main' }), /must be given together/);
});

test('repoRoot outside a repository says so', t => {
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'pullpilot-norepo-'));
  t.after(() => require('node:fs').rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => git.repoRoot(dir), /Not inside a git repository/);
});
