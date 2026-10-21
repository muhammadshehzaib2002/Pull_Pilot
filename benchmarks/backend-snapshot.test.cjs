const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { createSnapshot, validateSnapshot } = require('./backend-snapshot.cjs');

test('committed baseline snapshots refuse overwrite, detect compiled tampering and reject path traversal', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-baseline-'));
  try {
    const output = path.join(temporary, 'snapshot');
    const manifest = createSnapshot('HEAD', output);
    assert.ok(manifest.compiled.length > 0);
    const root = path.resolve(__dirname, '..');
    const committedLock = JSON.parse(execFileSync('git', ['show', `${manifest.gitCommit}:package-lock.json`], { cwd: root }));
    const currentLock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    // Dependency edits need not be committed to run tests. A historical build
    // must still refuse the changed lock; never weaken or rewrite its receipt.
    if (isDeepStrictEqual(committedLock, currentLock)) {
      assert.equal(validateSnapshot(output).manifest.gitCommit, manifest.gitCommit);
    } else {
      assert.throws(() => validateSnapshot(output), /SDK lock differs/);
    }
    assert.throws(() => createSnapshot('HEAD', output), /already exists/);
    const target = path.join(output, 'dist', manifest.compiled[0][0]);
    const original = fs.readFileSync(target);
    fs.appendFileSync(target, '\n// unexpected modification');
    assert.throws(() => validateSnapshot(output), /content mismatch/);
    fs.writeFileSync(target, original);
    manifest.compiled[0][0] = '../../outside';
    fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest));
    assert.throws(() => validateSnapshot(output), /content mismatch/);
  } finally {
    assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
