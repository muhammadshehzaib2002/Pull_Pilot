'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { classify, screen, headHunks, changeList, sourceOnlyFix } = require('./build-pairs.cjs');

const change = (p, lines, over = {}) => ({ path: p, lines, oldMode: '100644', newMode: '100644', status: 'M', ...over });

test('files are sorted into source, tests, docs and other', () => {
  assert.deepEqual(['src/a.go', 'src/a_test.go', 'tests/x.py', 'lib/foo.spec.ts', 'CHANGELOG.md', 'src/x.c', 'Dockerfile', 'web/t.html']
    .map(classify), ['source', 'test', 'test', 'test', 'doc', 'source', 'other', 'other']);
});

test('screening keeps small single-language source fixes and says why others are dropped', () => {
  const ok = screen([change('src/a.go', 10), change('src/a_test.go', 40), change('CHANGELOG.md', 2)]);
  assert.deepEqual([ok.sources.map(s => s.path), ok.lines, ok.group], [['src/a.go'], 10, 'Go']);
  assert.equal(screen([change('src/a.go', 10), change('Dockerfile', 1)]).reason, 'NON_SOURCE_CHANGE');
  assert.equal(screen([change('tests/x.py', 5)]).reason, 'NO_SOURCE_CHANGE');
  assert.equal(screen([change('src/a.go', 1)]).reason, 'SOURCE_LINES_OUT_OF_RANGE');
  assert.equal(screen([change('src/a.go', 400)]).reason, 'SOURCE_LINES_OUT_OF_RANGE');
  assert.equal(screen([change('a.py', 5), change('b.go', 5)]).reason, 'MIXED_LANGUAGES');
  assert.equal(screen([change('a.c', 5), change('a.h', 5)]).group, 'C/C++');
  assert.equal(screen([change('a.go', null)]).reason, 'BINARY_CHANGE');
  assert.equal(screen(Array.from({ length: 7 }, (_, i) => change(`f${i}.go`, 2))).reason, 'TOO_MANY_SOURCE_FILES');
  assert.equal(screen([change('a.go', 5, { newMode: '120000' })]).reason, 'UNSUPPORTED_MODE');
});

test('answer-key ranges are the head-side lines of each hunk, and the insertion point for pure deletions', () => {
  const diff = ['--- a/x.go', '+++ b/x.go', '@@ -10,2 +10,3 @@', '+a', '@@ -40,3 +41,0 @@', '-b', '--- a/y.go', '+++ /dev/null', '@@ -1 +0,0 @@'].join('\n');
  assert.deepEqual(headHunks(diff), [{ path: 'x.go', start_line: 10, end_line: 12 }, { path: 'x.go', start_line: 41, end_line: 42 }]);
});

test('raw and numstat output are joined per path', () => {
  const raw = Buffer.from(`:100644 100644 ${'a'.repeat(40)} ${'b'.repeat(40)} M\0src/a.go\0:000000 100644 ${'0'.repeat(40)} ${'c'.repeat(40)} A\0img.png\0`);
  const numstat = Buffer.from('3\t1\tsrc/a.go\0-\t-\timg.png\0');
  assert.deepEqual(changeList(raw, numstat).map(c => [c.path, c.status, c.lines]), [['src/a.go', 'M', 4], ['img.png', 'A', null]]);
});

test('the fixed commit keeps only source changes, so tests cannot reveal the bug', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secfix-')), bare = path.join(dir, 'repo.git'), work = path.join(dir, 'w');
  const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString().trim();
  try {
    fs.mkdirSync(work); g(work, 'init', '-q');
    fs.writeFileSync(path.join(work, 'a.go'), 'v1\n'); fs.writeFileSync(path.join(work, 'a_test.go'), 't1\n');
    g(work, 'add', '-A'); g(work, 'commit', '-qm', 'parent');
    fs.writeFileSync(path.join(work, 'a.go'), 'v2\n'); fs.writeFileSync(path.join(work, 'a_test.go'), 't2\n');
    g(work, 'add', '-A'); g(work, 'commit', '-qm', 'fix');
    g(dir, 'clone', '-q', '--bare', work, bare);
    const parent = g(bare, 'rev-parse', 'HEAD~1'), fix = g(bare, 'rev-parse', 'HEAD');
    const raw = execFileSync('git', ['diff', '--raw', '--abbrev=40', '-z', parent, fix], { cwd: bare });
    const all = changeList(raw, Buffer.alloc(0)), sources = all.filter(c => classify(c.path) === 'source');
    const fixed = sourceOnlyFix(bare, parent, fix, sources, all);
    assert.notEqual(fixed, fix);
    assert.equal(g(bare, 'diff', '--name-only', fixed, parent), 'a.go');
    assert.equal(g(bare, 'show', `${fixed}:a.go`), 'v2');
    assert.equal(g(bare, 'show', `${fixed}:a_test.go`), 't1');
    assert.equal(sourceOnlyFix(bare, parent, fix, sources, all), fixed, 'deterministic');
    assert.equal(sourceOnlyFix(bare, parent, fix, all, all), fix, 'no withheld files: the real fix commit');
    const removed = sourceOnlyFix(bare, parent, fix, [{ path: 'a.go', status: 'D' }], all);
    assert.equal(g(bare, 'ls-tree', '--name-only', removed), 'a_test.go', 'a source file the fix deleted is removed in a bare repository');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
