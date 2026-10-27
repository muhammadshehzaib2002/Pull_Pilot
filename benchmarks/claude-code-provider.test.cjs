'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { claudeCodeArgs, claudeCodeProvider } = require('./claude-code-provider.cjs');
const { BaseAiProvider } = require('../apps/backend/dist/services/ai/providers/base.provider.js');
const { reviewEvidenceReferences } = require('../apps/backend/dist/services/ai/review-evidence-references.js');
const { cases } = require('./corpus.json');

const schema = path.join(__dirname, 'aacr', 'codex-output-schema.json');
const item = cases.find(c => c.id === 'seed-payments-signature-bypass-bug');
const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 30 };
const reply = output => async () => ({ exitCode: 0, stderr: '', stdout: JSON.stringify({ type: 'result', subtype: 'success',
  is_error: false, structured_output: output, usage, modelUsage: { 'claude-test': {} } }) });
const finding = id => ({ filePath: item.files?.[0]?.path ?? 'src/x.js', lineNumber: 1, anchorId: null, anchorText: '',
  agentType: 'SECURITY', priority: 'CRITICAL', issue: 'Signature check removed.', suggestion: 'Restore it.',
  evidence: { trigger: 'Forged webhook.', before: 'Rejected.', after: 'Accepted.', fixPreserves: 'Valid events.', references: [{ id }] } });

test('Claude Code review runs without tools, hooks, MCP servers or permission bypass', () => {
  const args = claudeCodeArgs('claude-test', schema);
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  for (const flag of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--no-chrome']) assert.ok(args.includes(flag));
  assert.equal(JSON.parse(args[args.indexOf('--settings') + 1]).disableAllHooks, true);
  for (const flag of ['--dangerously-skip-permissions', '--fallback-model', '--bare']) assert.equal(args.includes(flag), false);
  assert.throws(() => claudeCodeArgs('bad model; rm', schema), /Invalid Claude model name/);
});

test('Claude Code answers still pass PullPilot evidence validation and report usage', async () => {
  const ref = [...reviewEvidenceReferences(item.diff).values()][0];
  const seen = [];
  const provider = claudeCodeProvider(BaseAiProvider, { model: 'claude-test', binary: 'claude',
    launch: reply({ schemaVersion: 2, findings: [{ ...finding(ref.id), filePath: ref.path, lineNumber: ref.lineNumber }] }) });
  const findings = await provider.analyzeCode(item.diff, [], undefined, { onUsage: u => seen.push(u) });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].evidence.references[0].path, ref.path);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'CLAUDE_CODE_PLAN');
});

test('Claude Code answers citing an unknown line are rejected, not returned as findings', async () => {
  const provider = claudeCodeProvider(BaseAiProvider, { model: 'claude-test', binary: 'claude',
    launch: reply({ schemaVersion: 2, findings: [finding('e1_' + '0'.repeat(32))] }) });
  await assert.rejects(provider.analyzeCode(item.diff, [], undefined, {}), e => e.validationCode === 'reference-not-supplied');
});
