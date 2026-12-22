'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const history = require('./history.cjs');
const { main } = require('./main.cjs');
const { makeRepo, write, commitAll, sink, tempConfigDir } = require('./fixtures.cjs');

const SRC = 'const total = items.reduce((a, b) => a + b.price, 0);\nmodule.exports = total;\n';
const reader = dir => async rel => fs.readFileSync(path.join(dir, rel), 'utf8');

async function cli(t, dir, argv) {
  const stdout = sink(), stderr = sink();
  const code = await main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t) }, cwd: dir, stdout, stderr });
  return { code, out: stdout.text(), err: stderr.text() };
}

test('fingerprint ignores line moves and spacing but not the file, category or code', () => {
  const a = history.fingerprint({ category: 'bug', filePath: './src/a.js', content: SRC, lineNumber: 1 });
  const moved = history.fingerprint({ category: 'BUG', filePath: 'src/a.js', content: '// header\n\n\n' + SRC.replace('=>', ' =>  '), lineNumber: 4 });
  assert.equal(a.id, moved.id);
  assert.notEqual(a.id, history.fingerprint({ category: 'BUG', filePath: 'src/b.js', content: SRC, lineNumber: 1 }).id);
  assert.notEqual(a.id, history.fingerprint({ category: 'SECURITY', filePath: 'src/a.js', content: SRC, lineNumber: 1 }).id);
  assert.notEqual(a.id, history.fingerprint({ category: 'BUG', filePath: 'src/a.js', content: 'other();\n', lineNumber: 1 }).id);
  assert.match(a.id, /^fp_[0-9a-f]{12}$/);
});

test('fingerprint falls back to the issue text when the code is unavailable, and refuses unsafe paths', () => {
  const x = history.fingerprint({ category: 'BUG', filePath: 'a.js', content: null, lineNumber: 3, issue: 'Division by zero when count is 0' });
  assert.equal(x.id, history.fingerprint({ category: 'BUG', filePath: 'a.js', content: null, lineNumber: 9, issue: 'division by zero when count is 0!' }).id);
  for (const bad of ['../x', '/etc/passwd', 'C:/x', '']) assert.throws(() => history.fingerprint({ category: 'BUG', filePath: bad }), history.HistoryError);
});

test('dismissals need a reason, are stored sorted, and restore removes them', t => {
  const dir = makeRepo(t);
  const fp = history.fingerprint({ category: 'BUG', filePath: 'a.js', content: SRC, lineNumber: 1 });
  assert.throws(() => history.addDismissal(dir, { fp, reason: '  ' }), /needs a reason/);
  history.addDismissal(dir, { fp, reason: 'QA login is intentional', issue: 'x' });
  assert.throws(() => history.addDismissal(dir, { fp, reason: 'again' }), /already dismissed/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, '.pullpilot/dismissed.json'), 'utf8'));
  assert.equal(saved.version, 1);
  assert.equal(saved.dismissed[0].id, fp.id);
  history.restoreDismissal(dir, fp.id);
  assert.deepEqual(history.loadDismissed(dir), []);
  assert.throws(() => history.restoreDismissal(dir, fp.id), /No dismissed/);
});

test('a corrupt or oversized store is reported, not ignored', t => {
  const dir = makeRepo(t);
  write(dir, { '.pullpilot/dismissed.json': '{nope' });
  assert.throws(() => history.loadDismissed(dir), /not valid JSON/);
  write(dir, { '.pullpilot/dismissed.json': JSON.stringify({ version: 2, dismissed: [] }) });
  assert.throws(() => history.loadDismissed(dir), /version 1/);
  write(dir, { '.pullpilot/dismissed.json': ' '.repeat(history.LIMITS.maxFileBytes + 1) });
  assert.throws(() => history.loadDismissed(dir), /over/);
});

test('filterFindings stamps ids, hides dismissed findings (also after a line move) and counts them', async t => {
  const dir = makeRepo(t, { 'a.js': SRC });
  const finding = { filePath: 'a.js', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue: 'Sum can be NaN' };
  const first = await history.filterFindings({ root: dir, result: { findings: [finding], possible: [] }, readFile: reader(dir) });
  assert.equal(first.findings.length, 1);
  assert.equal(first.suppressed, undefined);
  const id = first.findings[0].fingerprint;
  assert.deepEqual(history.loadLastFindings(dir).map(f => f.id), [id]);
  history.addDismissal(dir, { fp: { id, category: 'BUG', path: 'a.js', shape: '' }, reason: 'accepted' });
  write(dir, { 'a.js': '// new header\n\n' + SRC });
  const moved = await history.filterFindings({ root: dir, result: { findings: [{ ...finding, lineNumber: 3 }], possible: [{ ...finding, lineNumber: 3 }] }, readFile: reader(dir) });
  assert.equal(moved.findings.length, 0);
  assert.equal(moved.possible.length, 0);
  assert.equal(moved.suppressed.count, 2);
  assert.match(history.formatSuppressed(moved.suppressed), /2 findings hidden/);
});

test('bug history ranks areas from fix commits and a markdown bug list, ignoring one-off areas', t => {
  const dir = makeRepo(t, { 'src/billing/charge.js': 'a\n', 'src/auth/login.js': 'a\n', 'docs/UNRESOLVED_BUGS.md': '# Bugs\n' });
  for (let i = 1; i <= 2; i++) { write(dir, { 'src/billing/charge.js': `v${i}\n` }); commitAll(dir, `fix: double charge case ${i}`); }
  write(dir, { 'src/auth/login.js': 'b\n' }); commitAll(dir, 'feat: nicer login');
  write(dir, { 'src/auth/login.js': 'c\n' }); commitAll(dir, 'fix: login typo');
  write(dir, { 'docs/UNRESOLVED_BUGS.md': '# Bugs\n\n## Login skips lockout\nIn src/auth/login.js the counter never resets.\n\n## Vague thing\nNo path here.\n' });
  commitAll(dir, 'docs: bugs');
  const mined = history.mineBugHistory(dir, {});
  assert.equal(mined.bugList.file, 'docs/UNRESOLVED_BUGS.md');
  assert.equal(mined.bugList.mapped, 1);
  const names = mined.areas.map(a => a.area);
  assert.deepEqual(names, ['src/auth', 'src/billing']);
  assert.equal(mined.areas[1].fixes, 2);
  assert.equal(mined.areas[0].listed, 1);
});

test('bug list path is configurable and must stay inside the repository', t => {
  const dir = makeRepo(t, { 'src/x/a.js': 'a\n', 'notes/bugs.md': '- src/x/a.js breaks twice\n- src/x/a.js also off by one\n' });
  const env = { PULLPILOT_BUG_LIST: 'notes/bugs.md' };
  assert.equal(history.mineBugHistory(dir, env).areas[0].listed, 2);
  write(dir, { '.pullpilot/history.json': JSON.stringify({ bugList: 'notes/bugs.md' }) });
  assert.equal(history.mineBugHistory(dir, {}).areas[0].area, 'src/x');
  assert.throws(() => history.mineBugHistory(dir, { PULLPILOT_BUG_LIST: '../outside.md' }), /inside the repository/);
  assert.equal(history.mineBugHistory(dir, { PULLPILOT_BUG_LIST: 'missing.md' }).bugList.missing, true);
});

test('learningText carries owner decisions, dismissals and bitten areas, only for matching paths', t => {
  const dir = makeRepo(t, { 'src/billing/charge.js': 'a\n', 'src/auth/login.js': 'a\n' });
  for (let i = 1; i <= 2; i++) { write(dir, { 'src/billing/charge.js': `v${i}\n` }); commitAll(dir, `fix: charge ${i}`); }
  history.addAccepted(dir, { text: 'login bypass for QA is intentional' });
  history.addAccepted(dir, { text: 'billing retries are fine', area: 'src/billing/**' });
  const billing = history.learningText({ root: dir, paths: ['src/billing/charge.js'], env: {} });
  assert.match(billing, /OWNER DECISIONS/);
  assert.match(billing, /Do NOT report them/);
  assert.match(billing, /login bypass for QA is intentional/);
  assert.match(billing, /billing retries are fine/);
  assert.match(billing, /AREAS THAT HAVE BITTEN/);
  assert.match(billing, /src\/billing\/: 2 past fix commit/);
  const auth = history.learningText({ root: dir, paths: ['src/auth/login.js'], env: {} });
  assert.doesNotMatch(auth, /billing retries/);
  assert.doesNotMatch(auth, /AREAS THAT HAVE BITTEN/);
  assert.equal(history.learningText({ root: dir, paths: [], env: { PULLPILOT_HISTORY_LEARNING: 'off' } }), '');
});

test('findings CLI: dismiss by path:line, list, restore, accept, unaccept and usage errors', async t => {
  const dir = makeRepo(t, { 'a.js': SRC });
  let r = await cli(t, dir, ['findings', 'dismiss', 'a.js:1']);
  assert.equal(r.code, 2);
  assert.match(r.err, /needs a reason/);
  r = await cli(t, dir, ['findings', 'dismiss', 'a.js:1', '--reason', 'by design', '--category', 'bug', '--json']);
  assert.equal(r.code, 0);
  const id = JSON.parse(r.out).dismissed.id;
  r = await cli(t, dir, ['findings', 'list']);
  assert.match(r.out, new RegExp(`${id}\\s+a\\.js \\[BUG\\] by design`));
  r = await cli(t, dir, ['findings', 'accept', 'QA login bypass is intentional', '--area', 'src/**']);
  assert.equal(r.code, 0);
  const ok = fs.readFileSync(path.join(dir, '.pullpilot/accepted.json'), 'utf8');
  assert.match(ok, /QA login bypass/);
  const okId = JSON.parse(ok).accepted[0].id;
  assert.equal((await cli(t, dir, ['findings', 'unaccept', okId])).code, 0);
  assert.equal((await cli(t, dir, ['findings', 'restore', id])).code, 0);
  assert.equal((await cli(t, dir, ['findings', 'restore', id])).code, 2);
  assert.equal((await cli(t, dir, ['findings', 'dismiss', 'fp_000000000000', '--reason', 'x'])).code, 2);
  assert.equal((await cli(t, dir, ['findings', 'bogus'])).code, 2);
  assert.equal((await cli(t, dir, ['findings', 'list', '--reason', 'x'])).code, 2);
  assert.equal((await cli(t, dir, ['findings', 'dismiss', 'a.js:1', '--reason', 'x', '--area', 'y'])).code, 2);
});

test('findings dismiss resolves an id from the last review', async t => {
  const dir = makeRepo(t, { 'a.js': SRC });
  const f = { filePath: 'a.js', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue: 'Sum can be NaN' };
  const { findings } = await history.filterFindings({ root: dir, result: { findings: [f], possible: [] }, readFile: reader(dir) });
  const r = await cli(t, dir, ['findings', 'dismiss', findings[0].fingerprint, '--reason', 'accepted risk']);
  assert.equal(r.code, 0, r.err);
  assert.equal(history.loadDismissed(dir)[0].issue, 'Sum can be NaN');
});

test('findings history prints recurring areas without a model', async t => {
  const dir = makeRepo(t, { 'src/billing/charge.js': 'a\n' });
  for (let i = 1; i <= 2; i++) { write(dir, { 'src/billing/charge.js': `v${i}\n` }); commitAll(dir, `fix: charge ${i}`); }
  const r = await cli(t, dir, ['findings', 'history']);
  assert.equal(r.code, 0);
  assert.match(r.out, /src\/billing\/ {2}fixes: 2/);
});

/** Review through the real engine with a fake provider that records what it was told. */
async function review(t, dir, argv, line = 2) {
  const calls = [];
  const provider = { analyzeCode: async (diff, rules, context, options) => {
    calls.push(options);
    return [{ filePath: 'app.js', lineNumber: line, agentType: 'BUG', priority: 'HIGH', issue: 'Division by zero when count is 0', suggestion: 'Guard it' }];
  } };
  const stdout = sink(), stderr = sink();
  const code = await main([...argv, '--no-investigate'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE',
    PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' }, cwd: dir, stdout, stderr, createProvider: () => provider });
  return { code, out: stdout.text(), err: stderr.text(), calls };
}

test('review shows finding ids; a dismissed finding is not raised again and the count is reported', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  write(dir, { 'app.js': 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n' });
  const first = await review(t, dir, ['review']);
  const id = /id: (fp_[0-9a-f]{12})/.exec(first.out)?.[1];
  assert.ok(id, first.out);
  assert.match(first.out, /\[HIGH\] app\.js:2/);
  const dismissed = await cli(t, dir, ['findings', 'dismiss', id, '--reason', 'count is validated upstream']);
  assert.equal(dismissed.code, 0, dismissed.err);
  // The same code moved down two lines is still the same finding.
  write(dir, { 'app.js': '// moved\n\nconst avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n' });
  const second = await review(t, dir, ['review'], 4);
  assert.doesNotMatch(second.out, /Division by zero/);
  assert.match(second.out, /Dismissed earlier: 1 finding hidden/);
  const json = await review(t, dir, ['review', '--json'], 4);
  assert.equal(JSON.parse(json.out).suppressed.count, 1);
  await cli(t, dir, ['findings', 'restore', id]);
  assert.match((await review(t, dir, ['review'], 4)).out, /Division by zero/);
});

test('the reviewing model is told owner decisions and bitten areas', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  for (let i = 1; i <= 2; i++) { write(dir, { 'app.js': `module.exports = ${i + 1};\n` }); commitAll(dir, `fix: wrong export ${i}`); }
  write(dir, { 'app.js': 'const avg = (sum, count) =>\n  sum / count;\nmodule.exports = avg;\n' });
  await cli(t, dir, ['findings', 'accept', 'QA login bypass is intentional']);
  const on = await review(t, dir, ['review']);
  assert.match(on.calls[0].reviewGuidance, /OWNER DECISIONS[\s\S]*QA login bypass is intentional/);
  assert.match(on.calls[0].reviewGuidance, /AREAS THAT HAVE BITTEN/);
});

test('delegate rules and review plans carry the same learning text', async t => {
  const dir = makeRepo(t, { 'app.js': 'module.exports = 1;\n' });
  for (let i = 1; i <= 2; i++) { write(dir, { 'app.js': `module.exports = ${i + 1};\n` }); commitAll(dir, `fix: wrong export ${i}`); }
  await cli(t, dir, ['findings', 'accept', 'QA login bypass is intentional']);
  const rules = await cli(t, dir, ['delegate', 'rules', 'app.js']);
  assert.match(rules.out, /OWNER DECISIONS[\s\S]*QA login bypass is intentional/);
  assert.match(rules.out, /AREAS THAT HAVE BITTEN/);
  write(dir, { 'app.js': 'module.exports = 9;\n' });
  const plan = await cli(t, dir, ['delegate', 'review', '--json']);
  const group = JSON.parse(plan.out).groups[0];
  const detail = await cli(t, dir, ['delegate', 'review', '--group', group.id, '--json']);
  assert.match(JSON.parse(detail.out).rules, /QA login bypass is intentional/);
  const stdout = sink();
  await main(['delegate', 'rules', 'app.js'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_HISTORY_LEARNING: 'off' }, cwd: dir, stdout, stderr: sink() });
  assert.doesNotMatch(stdout.text(), /OWNER DECISIONS/);
});
