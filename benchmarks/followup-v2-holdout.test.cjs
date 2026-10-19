const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sha, corpusHash } = require('./lib.cjs');
const { inputFor } = require('./run.cjs');
const corpus = require('./holdouts/quality-followup-v2-20261019/corpus.json');
const snapshots = require('./holdouts/quality-followup-v2-20261019/snapshots.json');
const freeze = require('./holdouts/quality-followup-v2-20261019/freeze.json');

test('follow-up confirmation targets, source excerpts, source pins and input hashes are frozen independently of model output', () => {
  assert.equal(corpusHash(corpus), freeze.corpusSha256);
  assert.equal(corpus.cases.length, 4);
  assert.equal(freeze.promptChangesAllowed, false);
  const prior = new Set(['./corpus.json', './holdouts/public-pr-v2/corpus.json', './holdouts/quality-confirmation-20261019/corpus.json', './holdouts/quality-followup-20261019/corpus.json'].flatMap(p => require(p).cases.map(c => c.provenance.url)));
  for (const snapshot of snapshots) {
    assert.ok(!prior.has(snapshot.provenance.url));
    assert.equal(sha(JSON.stringify(snapshot.files)), snapshot.provenance.sourceSha256);
    assert.equal(snapshot.regressionEvidence.executedLocally, false);
    assert.match(snapshot.provenance.licenseText, /Permission is hereby granted/);
  }
  for (const item of corpus.cases) {
    assert.equal(sha(inputFor(item)), freeze.inputs.find(c => c.caseId === item.id).inputSha256);
    for (const bug of item.expectedBugs) assert.ok(!JSON.stringify(inputFor(item)).includes(bug.description));
    for (const excerpt of item.changedSource) {
      const source = item.files.find(f => f.path === excerpt.path).after.split(/\r?\n/);
      assert.equal(excerpt.content, source.slice(excerpt.startLine - 1, excerpt.endLine).join('\n'));
    }
  }
});
test('follow-up confirmation source diffs reproduce their exact after state without executing upstream code', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pullpilot-confirmation-'));
  try {
    for (const [index, item] of corpus.cases.entries()) {
      const folder = path.join(temporary, String(index)); fs.mkdirSync(folder);
      for (const file of item.files) {
        const target = path.resolve(folder, file.path); assert.ok(target.startsWith(folder + path.sep));
        fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file.before);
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
