'use strict';

// Runs the real compiled discovery engine; build it first with
// `npm run build --workspace=apps/backend`. The AI provider is always a fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const { main } = require('./main.cjs');
const discovery = require('./discovery.cjs');
const { makeRepo, write, commitAll, sink, tempConfigDir } = require('./fixtures.cjs');

const DOCS = '# Data rules\n\n- Every read must always filter `deletedAt` so deleted users stay hidden.\n- Always answer the user in plain words.\n';
const SOURCE = 'export async function list() { return prisma.user.findMany({ where: { deletedAt: null } }); }\n';

async function cli(t, dir, argv, env = {}, provider) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', ...env },
    cwd: dir, stdout, stderr, ...(provider ? { createProvider: () => provider } : {}) });
  return { code, out: stdout.text(), err: stderr.text() };
}

/** A repository whose docs, code and history each teach one convention. */
function projectRepo(t, extra = {}) {
  const dir = makeRepo(t, { 'CLAUDE.md': DOCS, 'src/services/user.ts': SOURCE, ...extra });
  for (const subject of ['fix(billing): stop charging twice on retry', 'fix(payments): duplicate charge when webhook repeats']) {
    write(dir, { 'src/services/payment.ts': `// ${subject}\n` });
    commitAll(dir, subject);
  }
  return dir;
}

test('rules discover lists conventions from docs and history with their evidence, skipping process lines', async t => {
  const { code, out } = await cli(t, projectRepo(t), ['rules', 'discover']);
  assert.equal(code, 0);
  assert.match(out, /Docs read: CLAUDE\.md/);
  assert.match(out, /\[project docs, high\] Every read must always filter `deletedAt`/);
  assert.match(out, /evidence: CLAUDE\.md:3/);
  assert.match(out, /\[past fixes, medium\] Concurrent or repeated requests/);
  assert.match(out, /Commits read: 3 \(2 fixes\)/);
  assert.doesNotMatch(out, /plain words/);
});

test('rules discover --format json returns the rules and the receipt', async t => {
  const { code, out } = await cli(t, projectRepo(t), ['rules', 'discover', '--format', 'json']);
  assert.equal(code, 0);
  const parsed = JSON.parse(out);
  assert.equal(parsed.receipt.version, 1);
  assert.deepEqual(parsed.receipt.instructions.files, ['CLAUDE.md']);
  assert.ok(parsed.rules.every(rule => rule.id && rule.source && rule.evidence));
});

test('discovery can be switched off by environment or by .aipr.yml', async t => {
  const off = await cli(t, projectRepo(t), ['rules', 'discover'], { PULLPILOT_RULE_DISCOVERY: 'off' });
  assert.match(off.out, /Convention discovery is off/);
  const optedOut = await cli(t, projectRepo(t, { '.aipr.yml': 'discovered_rules: false\n' }), ['rules', 'discover', '--format', 'json']);
  assert.deepEqual(JSON.parse(optedOut.out), { disabled: true });
});

test('ignored paths are never read for conventions', async t => {
  const dir = projectRepo(t, { '.aipr.yml': 'ignore:\n  - "legacy/**"\n', 'legacy/AGENTS.md': '- Every legacy read must always call `legacyOnly()`.\n' });
  const { out } = await cli(t, dir, ['rules', 'discover']);
  assert.doesNotMatch(out, /legacyOnly/);
});

test('an empty repository with no commits learns nothing and does not fail', async t => {
  const dir = makeRepo(t, {});
  write(dir, { 'notes.txt': 'hello\n' });
  const { code, out } = await cli(t, dir, ['rules', 'discover']);
  assert.equal(code, 0);
  assert.match(out, /Learned 0 project convention/);
});

test('scan reports the learned count and each group carries the conventions', async t => {
  const dir = projectRepo(t);
  const manifest = JSON.parse((await cli(t, dir, ['scan', '--format', 'json'])).out);
  assert.ok(manifest.conventions.learned >= 2);
  const group = manifest.groups.find(item => item.paths.includes('src/services/user.ts'));
  const { out } = await cli(t, dir, ['scan', '--group', group.id]);
  assert.match(out, /PROJECT CONVENTIONS \(learned automatically/);
  assert.match(out, /Every read must always filter `deletedAt`/);
  assert.match((await cli(t, dir, ['scan'])).out, /Project conventions: \d+ learned/);
});

test('delegate rules and rules check include the conventions for the given paths', async t => {
  const dir = projectRepo(t);
  assert.match((await cli(t, dir, ['delegate', 'rules', 'src/services/user.ts'])).out, /PROJECT CONVENTIONS[\s\S]*deletedAt/);
  assert.match((await cli(t, dir, ['rules', 'check', 'src/services/user.ts'])).out, /PROJECT CONVENTIONS[\s\S]*deletedAt/);
});

test('local review passes conventions to the provider apart from binding owner rules', async t => {
  const dir = projectRepo(t);
  write(dir, { 'src/services/user.ts': SOURCE + 'export const all = () => prisma.user.findMany();\n' });
  const calls = [];
  const provider = { analyzeCode: async (diff, rules, context, options) => { calls.push({ rules, options }); return []; } };
  const { code } = await cli(t, dir, ['review'], {}, provider);
  assert.equal(code, 0);
  assert.match(calls[0].options.projectConventions, /deletedAt/);
  assert.doesNotMatch(calls[0].rules.join('\n'), /deletedAt/);
  const off = []; await cli(t, dir, ['review'], { PULLPILOT_RULE_DISCOVERY: 'off' }, { analyzeCode: async (d, r, c, options) => { off.push(options); return []; } });
  assert.equal(off[0].projectConventions, undefined);
});

test('readHistory parses subjects, bodies and changed files', t => {
  const dir = makeRepo(t, { 'a.js': '1\n' });
  write(dir, { 'b.js': '2\n' });
  commitAll(dir, 'fix: second\n\nBody line');
  const [latest] = discovery.readHistory(dir, 10);
  assert.deepEqual(latest.files, ['b.js']);
  assert.equal(latest.subject, 'fix: second');
  assert.equal(latest.body, 'Body line');
});
