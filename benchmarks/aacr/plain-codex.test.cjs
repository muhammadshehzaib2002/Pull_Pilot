'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { plainArgs, parsePlainEvents, selectCases, outsideRepo } = require('./plain-codex.cjs');

const stream = (...events) => ({ exitCode: 0, expired: false, stderr: '', stdout: events.map(e => JSON.stringify(e)).join('\n') });
const done = { type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 10, cached_input_tokens: 50 } };
const answer = findings => ({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ findings }) } });
const command = cmd => ({ type: 'item.completed', item: { type: 'command_execution', command: cmd } });

test('runs read-only with no web search or MCP servers', () => {
  const args = plainArgs({ model: 'gpt-6.1-sol', schema: '/s.json' });
  assert.deepEqual(args.slice(args.indexOf('--sandbox'), args.indexOf('--sandbox') + 2), ['--sandbox', 'read-only']);
  for (const setting of ['web_search="disabled"', 'mcp_servers={}', 'approval_policy="never"']) assert.ok(args.includes(setting));
  assert.throws(() => plainArgs({ model: 'bad model;', schema: '/s.json' }), /Invalid Codex model/);
});

test('keeps valid findings, drops unusable ones, and records commands', () => {
  const parsed = parsePlainEvents(stream(command("/bin/zsh -lc 'git diff HEAD~1 HEAD'"), command("/bin/zsh -lc 'cat ../secret'"),
    answer([{ filePath: 'src/a.js', lineNumber: 4, severity: 'HIGH', issue: 'x' }, { filePath: '../etc/passwd', lineNumber: 1, severity: 'LOW', issue: 'y' },
      { filePath: 'src/b.js', lineNumber: 0, severity: 'LOW', issue: 'z' }]), done), 'm');
  assert.deepEqual(parsed.findings.map(f => f.filePath), ['src/a.js']);
  assert.equal(parsed.dropped, 2);
  assert.equal(parsed.commands.length, 2);
  assert.deepEqual(parsed.outsideRepoCommands, ["/bin/zsh -lc 'cat ../secret'"]);
  assert.equal(parsed.usage[0].inputTokens, 100);
});

test('classifies failures instead of returning an empty review', () => {
  assert.throws(() => parsePlainEvents({ ...stream(), exitCode: 1, stderr: 'You have hit your usage limit' }, 'm'), { reason: 'CODEX_PLAN_LIMIT' });
  assert.throws(() => parsePlainEvents({ ...stream(answer([]), done), expired: true }, 'm'), { reason: 'CODEX_TIMEOUT_UNCONFIRMED' });
  assert.throws(() => parsePlainEvents(stream({ type: 'item.completed', item: { type: 'agent_message', text: 'not json' } }, done), 'm'), { reason: 'CODEX_INVALID_FINAL_JSON' });
  assert.throws(() => parsePlainEvents(stream(answer([])), 'm'), { reason: 'CODEX_REQUEST_FAILED' });
});

test('flags commands that look outside the PR folder', () => {
  for (const c of ['ls /Users/me', 'cat ~/.codex/auth.json', 'cat ../../x', 'find . -name "*aacr*"']) assert.equal(outsideRepo(`/bin/zsh -lc '${c}'`), true, c);
  for (const c of ['git diff HEAD~1 HEAD', 'sed -n 1,80p src/x.py', 'rg foo 2>/dev/null']) assert.equal(outsideRepo(`/bin/zsh -lc '${c}'`), false, c);
});

test('picks only PRs the saved Pull Pilot run completed, in lock order', () => {
  const lock = { cases: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }] };
  const status = { coverage: [{ caseId: 'd', status: 'COMPLETE' }, { caseId: 'b', status: 'COMPLETE' }, { caseId: 'c', status: 'FAILED' }, { caseId: 'a', status: 'COMPLETE' }] };
  assert.deepEqual(selectCases(lock, status, 2).map(c => c.id), ['a', 'b']);
  assert.deepEqual(selectCases(lock, null, 3).map(c => c.id), ['a', 'b', 'c']);
});

const { sum, pullPilotCompleted } = require('./plain-codex-score.cjs');
test('joins the two Pull Pilot batches without counting a PR twice', () => {
  const lock = { cases: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id })) };
  const nov2 = { execution: { attemptedPRs: 3, failed: [{ caseId: 'b' }, { caseId: 'c' }] } };
  const nov3 = { coverage: [{ caseId: 'c', status: 'COMPLETE' }, { caseId: 'd', status: 'COMPLETE' }, { caseId: 'e', status: 'ERROR' }] };
  assert.deepEqual([...pullPilotCompleted(lock, nov2, nov3)].sort(), ['a', 'c', 'd']);
  assert.deepEqual(sum({ reviews: 2, defects: { found: 1, total: 5 } }, { reviews: 3, defects: { found: 2, total: 4 } }),
    { reviews: 5, defects: { found: 3, total: 9 } });
});
