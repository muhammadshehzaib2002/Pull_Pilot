const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { corpusHash, sha } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const snapshots = require('./holdouts/public-pr-v1/snapshots.json');
const versions = ['v1', 'v2'].map(version => ({
  corpus: require(`./holdouts/public-pr-${version}/corpus.json`),
  freeze: require(`./holdouts/public-pr-${version}/freeze.json`),
}));

test('new public PR holdout is frozen separately and target answers are withheld from reviewer input', () => {
  const previous = new Set(require('./real-pr-snapshots.json').map(s => s.provenance.url));
  for (const snapshot of snapshots) {
    assert.ok(!previous.has(snapshot.provenance.url));
    assert.equal(sha(JSON.stringify(snapshot.files)), snapshot.provenance.sourceSha256);
    assert.equal(snapshot.regressionEvidence.executedLocally, false);
    assert.match(snapshot.provenance.licenseText, /Permission is hereby granted/);
  }
  for (const { corpus, freeze } of versions) {
    assert.equal(corpusHash(corpus), freeze.corpusSha256);
    assert.equal(corpus.cases.length, 6);
    assert.equal(freeze.promptChangesAllowed, false);
    for (const item of corpus.cases) {
    const input = inputFor(item);
    assert.equal(sha(input), freeze.inputs.find(row => row.caseId === item.id).inputSha256);
    const text = JSON.stringify(input);
    assert.ok(!text.includes(item.id));
    assert.ok(!text.includes(item.provenance.url));
    for (const bug of item.expectedBugs) assert.ok(!text.includes(bug.description));
    assert.ok(Buffer.byteLength(item.diff) < 64 * 1024);
    const twin = corpus.cases.find(c => c.pairId === item.pairId && c.variant !== item.variant);
      assert.deepEqual(item.files.map(f => f.before), twin.files.map(f => f.after));
    }
  }
  assert.equal(versions[1].freeze.parentCorpusSha256, versions[0].freeze.corpusSha256);
  assert.deepEqual(versions[0].corpus.cases.map(c => c.expectedBugs), versions[1].corpus.cases.map(c => c.expectedBugs));
});
test('frozen holdout patches apply exactly without executing upstream source', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-holdout-'));
  try {
    for (const [index, item] of versions.flatMap(v => v.corpus.cases).entries()) {
      const folder = path.join(temporary, String(index));
      fs.mkdirSync(folder);
      for (const file of item.files) {
        const target = path.resolve(folder, file.path);
        assert.ok(target.startsWith(folder + path.sep));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.before);
      }
      fs.writeFileSync(path.join(folder, 'change.diff'), item.diff);
      execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '--', 'change.diff'], { cwd: folder, stdio: 'pipe' });
      for (const file of item.files) assert.equal(fs.readFileSync(path.join(folder, file.path), 'utf8'), file.after);
    }
  } finally {
    assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
