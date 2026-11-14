'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ocrArgs, parseOcr } = require('./ocr-aacr.cjs');

const manifest = (extra = {}) => ({ terminal_state: 'complete', coverage: { selected: [{ path: 'a.go' }], completed: [{ path: 'a.go' }], failed: [], waived: [], ...extra } });
const raw = (over = {}) => ({ status: 'complete', llm: { provider: 'chatgpt', model: 'gpt-6.1-sol' },
  summary: { input_tokens: 100, output_tokens: 20, total_tokens: 120, cache_read_tokens: 40 },
  comments: [{ path: 'a.go', start_line: 12, end_line: 14, severity: 'high', category: 'bug', content: 'nil deref' },
    { path: 'a.go', start_line: 0, content: 'unanchored' }],
  manifest: manifest(), ...over });

test('reviews the single synthetic commit with the pinned provider and model', () => {
  const args = ocrArgs({ repo: 'w', model: 'gpt-6.1-sol', output: 'o.json' });
  assert.deepEqual(args.slice(0, 5), ['review', '--repo', 'w', '--commit', 'HEAD']);
  assert.ok(args.includes('chatgpt') && args.includes('gpt-6.1-sol'));
  assert.ok(!args.includes('--effort') && !args.includes('--no-filter'), 'OCR defaults are kept');
  assert.throws(() => ocrArgs({ repo: 'w', model: 'x; rm', output: 'o' }));
});

test('a complete run keeps anchored findings and counts unanchored ones', () => {
  const r = parseOcr(raw(), { exitCode: 0, model: 'gpt-6.1-sol' });
  assert.equal(r.status, 'COMPLETE');
  assert.deepEqual(r.findings.map(f => [f.filePath, f.lineNumber]), [['a.go', 12]]);
  assert.equal(r.unanchored, 1);
  assert.equal(r.usage[0].cachedInputTokens, 40);
});

test('failed groups, budget cuts or non-zero exit are partial, not complete', () => {
  assert.equal(parseOcr(raw({ manifest: manifest({ failed: [{ path: 'a.go' }] }) }), { exitCode: 0, model: 'gpt-6.1-sol' }).status, 'PARTIAL');
  assert.equal(parseOcr(raw({ summary: { budget_exceeded: true } }), { exitCode: 0, model: 'gpt-6.1-sol' }).status, 'PARTIAL');
  assert.equal(parseOcr(raw(), { exitCode: 1, model: 'gpt-6.1-sol' }).status, 'PARTIAL');
  assert.equal(parseOcr(raw({ manifest: undefined }), { exitCode: 0, model: 'gpt-6.1-sol' }).status, 'PARTIAL');
});

test('a different model or missing output is refused with a reason', () => {
  assert.throws(() => parseOcr(raw({ llm: { provider: 'chatgpt', model: 'gpt-5' } }), { exitCode: 0, model: 'gpt-6.1-sol' }), { reason: 'OCR_MODEL_IDENTITY_MISMATCH' });
  assert.throws(() => parseOcr(null, { exitCode: 1, model: 'gpt-6.1-sol', stderr: 'usage limit reached' }), { reason: 'OCR_PLAN_LIMIT' });
  assert.throws(() => parseOcr(null, { exitCode: 1, model: 'gpt-6.1-sol', stderr: 'Not signed in' }), { reason: 'OCR_LOGIN_REQUIRED' });
  assert.throws(() => parseOcr(null, { exitCode: 1, model: 'gpt-6.1-sol', stderr: '' }), { reason: 'OCR_INVALID_OUTPUT' });
});
