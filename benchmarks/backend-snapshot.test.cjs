const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSnapshot, validateSnapshot } = require('./backend-snapshot.cjs');

test('committed baseline snapshots refuse overwrite, detect compiled tampering and reject path traversal', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-baseline-'));
  try {
    const output = path.join(temporary, 'snapshot');
    const manifest = createSnapshot('HEAD', output);
    assert.ok(manifest.compiled.length > 0);
    assert.equal(validateSnapshot(output).manifest.gitCommit, manifest.gitCommit);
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
