'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AUTO_FIX, REPORT_ONLY, buildPrompt, claudeArgs, parseRun, outsideRepo } = require('./ocr-delegate-claude.cjs');

const command = `---\ndescription: x\n---\n\nStep 1\n\n\`\`\`bash\nocr delegate preview [user-args]\n\`\`\`\n\n${AUTO_FIX}\n`;
const events = (...e) => ({ exitCode: 0, expired: false, stderr: '', stdout: e.map(x => JSON.stringify(x)).join('\n') });
const result = (extra = {}) => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 4,
  usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 },
  modelUsage: { 'claude-sonnet-5-5': {} }, structured_output: { findings: [{ filePath: 'a.c', lineNumber: 9, severity: 'High', issue: 'overflow' },
    { filePath: '../x', lineNumber: 1, severity: 'High', issue: 'bad path' }], coverage: { total_files: 1, reviewed_files: 1, skipped_files: 0 } }, ...extra });

test('adapts only the commit-mode argument and the auto-fix step of OCR\'s own command', () => {
  const p = buildPrompt(command);
  assert.ok(p.includes('ocr delegate preview --commit HEAD') && p.includes(REPORT_ONLY));
  assert.ok(!p.includes('[user-args]') && !p.includes(AUTO_FIX) && !p.startsWith('---'));
  assert.throws(() => buildPrompt('changed upstream text'));
});

test('Claude may run only ocr, git and read-only file tools', () => {
  const a = claudeArgs({ model: 'claude-sonnet-5-5', schema: require.resolve('./ocr-delegate-output-schema.json') });
  assert.equal(a[a.indexOf('--tools') + 1], 'Bash,Read,Grep,Glob');
  assert.ok(a.includes('Bash(ocr *)') && a.includes('Bash(git *)') && !a.includes('Edit') && !a.includes('Write'));
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk');
});

test('parses findings, usage and tool calls; drops unsafe paths', () => {
  const r = parseRun(events({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ocr delegate preview --commit HEAD' } }] } }, result()), 'claude-sonnet-5-5');
  assert.deepEqual(r.findings.map(f => f.filePath), ['a.c']);
  assert.equal(r.dropped, 1); assert.equal(r.usage[0].inputTokens, 130); assert.equal(r.tools[0].name, 'Bash');
});

test('limits, wrong model, max turns and timeouts are failures, never empty reviews', () => {
  const m = 'claude-sonnet-5-5';
  assert.throws(() => parseRun(events({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } }, result()), m), { reason: 'CLAUDE_CODE_PLAN_LIMIT' });
  assert.throws(() => parseRun(events(result({ modelUsage: { 'claude-haiku-5-5': {} } })), m), { reason: 'CLAUDE_CODE_MODEL_MISMATCH' });
  assert.throws(() => parseRun(events(result({ subtype: 'error_max_turns', is_error: true })), m), { reason: 'CLAUDE_CODE_MAX_TURNS' });
  assert.throws(() => parseRun({ ...events(), expired: true }, m), { reason: 'CLAUDE_CODE_TIMEOUT' });
  assert.throws(() => parseRun(events(result({ structured_output: null })), m), { reason: 'CLAUDE_CODE_INVALID_FINAL_JSON' });
});

test('flags tool use that is not ocr/git or that leaves the repository', () => {
  assert.equal(outsideRepo({ name: 'Bash', input: 'git --no-pager show HEAD -- a.c' }), false);
  assert.equal(outsideRepo({ name: 'Bash', input: 'cat ../../aacr/dataset.json' }), true);
  assert.equal(outsideRepo({ name: 'Bash', input: 'curl example.com' }), true);
  assert.equal(outsideRepo({ name: 'Read', input: 'C:/x/.benchmark-datasets/aacr/dataset.json' }), true);
});
