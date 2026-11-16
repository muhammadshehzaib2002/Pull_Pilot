'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { buildPrompt, claudeArgs, writeShim, outsideRepo, finding, completion } = require('./pullpilot-delegate-claude.cjs');

test('a run that reviewed no file fails instead of scoring its note as a finding', () => {
  const note = { filePath: 'a.proto', lineNumber: 1, severity: 'LOW', category: 'BUG', issue: 'The review is incomplete.' };
  assert.deepEqual(completion({ findings: [note], coverage: { reviewed: 0, skipped: 0 } }),
    { status: 'FAILED', reason: 'NOTHING_REVIEWED', findings: [], reportedFindings: [note], coverage: { reviewed: 0, skipped: 0 } });
  assert.equal(completion({ findings: [], coverage: { reviewed: 3, skipped: 0 } }).status, 'COMPLETE');
});

test('the delegate command tells the agent to run each group read on its own', () => {
  assert.match(buildPrompt(fs.readFileSync(path.resolve(__dirname, '../../plugins/pull-pilot/commands/delegate-review.md'), 'utf8')),
    /Run each readCommand as its own command, one group at a time, never inside a loop/);
});
const { parseRun } = require('./ocr-delegate-claude.cjs');

const command = fs.readFileSync(path.resolve(__dirname, '../../plugins/pull-pilot/commands/delegate-review.md'), 'utf8').replace(/\r\n/g, '\n');
const events = (...e) => ({ exitCode: 0, expired: false, stderr: '', stdout: e.map(x => JSON.stringify(x)).join('\n') });

test('adapts only the target of Pull Pilot\'s own delegate command and asks for the JSON report', () => {
  const p = buildPrompt(command);
  assert.ok(p.includes('Run pullpilot delegate review --json with --commit HEAD'));
  assert.ok(!p.includes('$ARGUMENTS') && !p.startsWith('---') && p.includes('confidence POSSIBLE'));
  assert.throws(() => buildPrompt('changed command text'));
});

test('Claude may run only pullpilot, git and read-only file tools', () => {
  const a = claudeArgs({ model: 'claude-sonnet-5-5', schema: require.resolve('./pullpilot-delegate-output-schema.json') });
  assert.equal(a[a.indexOf('--tools') + 1], 'Bash,Read,Grep,Glob');
  assert.ok(a.includes('Bash(pullpilot *)') && a.includes('Bash(git *)') && !a.includes('Edit') && !a.includes('Write'));
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.throws(() => claudeArgs({ model: 'bad model', schema: require.resolve('./pullpilot-delegate-output-schema.json') }));
});

test('keeps Pull Pilot\'s finding fields and marks worth-a-look leads as possible', () => {
  const r = parseRun(events({ type: 'result', subtype: 'success', is_error: false, num_turns: 3,
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, modelUsage: { 'claude-sonnet-5-5': {} },
    structured_output: { findings: [
      { filePath: 'a.c', lineNumber: 9, severity: 'HIGH', category: 'BUG', confidence: 'CONFIRMED', issue: 'overflow' },
      { filePath: 'b.c', lineNumber: 2, severity: 'LOW', category: 'BUG', confidence: 'POSSIBLE', issue: 'maybe null' },
      { filePath: '../x', lineNumber: 1, severity: 'LOW', category: 'BUG', confidence: 'CONFIRMED', issue: 'bad path' }], coverage: { reviewed: 2, skipped: 0 } } }),
  'claude-sonnet-5-5', finding);
  assert.deepEqual(r.findings, [{ filePath: 'a.c', lineNumber: 9, severity: 'HIGH', category: 'BUG', issue: 'overflow' },
    { filePath: 'b.c', lineNumber: 2, severity: 'LOW', category: 'BUG', issue: 'maybe null', confidence: 'POSSIBLE' }]);
  assert.equal(r.dropped, 1);
});

test('writes a pullpilot command for POSIX shells and cmd, and flags tool use outside the repository', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shim-'));
  try {
    writeShim(dir);
    assert.match(fs.readFileSync(path.join(dir, 'pullpilot'), 'utf8'), /^#!\/bin\/sh\nexec node ".*packages\/cli\/bin\/pullpilot\.cjs" "\$@"\n$/);
    assert.match(fs.readFileSync(path.join(dir, 'pullpilot.cmd'), 'utf8'), /pullpilot\.cjs" %\*/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(outsideRepo({ name: 'Bash', input: 'pullpilot context find parser --commit HEAD' }), false);
  assert.equal(outsideRepo({ name: 'Bash', input: 'git show HEAD -- a.c' }), false);
  assert.equal(outsideRepo({ name: 'Bash', input: 'cat ../../benchmarks/aacr/dataset.json' }), true);
  assert.equal(outsideRepo({ name: 'Read', input: 'D:/x/.benchmark-datasets/aacr/dataset.json' }), true);
});
