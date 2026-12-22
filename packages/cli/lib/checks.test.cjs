'use strict';

// Deterministic rule checks: no provider is ever created or called here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { main } = require('./main.cjs');
const checks = require('./checks.cjs');
const { makeRepo, write, run, sink, tempConfigDir } = require('./fixtures.cjs');

const CHECKS = `version: 1
checks:
  - id: user-soft-delete
    severity: high
    message: User queries must filter deletedAt null.
    files: ["src/**/*.ts"]
    exclude: ["**/*.test.ts"]
    match:
      kind: require-near
      call: ["prisma.user.findMany", "prisma.user.findFirst", "*.user.findUnique"]
      within: where
      require: { property: deletedAt, value: "null" }
  - id: date-only
    severity: medium
    message: Use todayDateOnly() for date-only columns.
    files: ["src/**/*.ts"]
    match: { kind: forbid, new: Date, args: 0 }
  - id: no-console
    severity: low
    message: No console.log.
    files: ["src/**/*.ts"]
    match: { kind: forbid, pattern: "console\\\\.log" }
  - id: route-auth
    severity: high
    message: Route files must use authenticate.
    files: ["src/routes/**/*.ts"]
    match: { kind: require-in-file, pattern: "authenticate" }
  - id: needs-test
    severity: medium
    message: Changed services need a test.
    files: ["src/services/**/*.ts"]
    exclude: ["**/*.test.ts"]
    match: { kind: pair-with-test }
`;

function cli(t, dir, argv, env = {}) {
  const stdout = sink(), stderr = sink();
  const createProvider = () => { throw new Error('rule checks must not create a provider'); };
  return main(argv, { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), REVIEW_LINTERS_ENABLED: 'false', ...env }, cwd: dir, stdout, stderr, createProvider })
    .then(code => ({ code, out: stdout.text(), err: stderr.text() }));
}

const run1 = async (text, files, opts = {}) => {
  const { checks: list } = checks.parseChecks(text);
  const map = new Map(Object.keys(files).map(p => [p, { path: p, added: opts.added?.[p] ?? null, deleted: false }]));
  return checks.runChecks({ checks: list, files: map, read: async p => files[p] ?? null, list: () => opts.repo ?? Object.keys(files) });
};
const ids = r => r.findings.map(f => `${f.ruleKeys[0]}@${f.filePath}:${f.lineNumber}`);

test('parseChecks validates ids, severity, kinds, regexes and unknown shapes', () => {
  assert.equal(checks.parseChecks(CHECKS).checks.length, 5);
  assert.throws(() => checks.parseChecks('checks: [{ id: a, message: m, severity: loud, match: { kind: forbid, pattern: x } }]'), /severity/);
  assert.throws(() => checks.parseChecks('checks: [{ id: a, message: m, match: { kind: nope } }]'), /match\.kind/);
  assert.throws(() => checks.parseChecks('checks: [{ id: a, message: m, match: { kind: forbid, pattern: "(" } }]'), /regular expression/);
  assert.throws(() => checks.parseChecks('checks: [{ id: a, message: m, match: { kind: forbid } }]'), /exactly one/);
  assert.throws(() => checks.parseChecks('checks: [{ id: a, message: m, match: { kind: forbid, pattern: x } }, { id: a, message: m, match: { kind: forbid, pattern: y } }]'), /duplicate/);
  assert.throws(() => checks.parseChecks('version: 2'), /unsupported version/);
  assert.throws(() => checks.parseChecks('checks: nope'), /must be a list/);
  assert.deepEqual(checks.parseChecks('').checks, []);
});

test('the documented example checks.yml parses and fires on the sample rules', async () => {
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../docs/checks.example.yml'), 'utf8');
  assert.equal(checks.parseChecks(text).checks.length, 5);
  const result = await run1(text, { 'src/routes/r.ts': 'const a = new Date();\nprisma.user.findMany({ where: { id } });\nconsole.log(1);\n' }, { repo: [] });
  assert.deepEqual(result.findings.map(f => f.ruleKeys[0]).sort(), ['date-only-helper', 'no-console-log', 'route-authenticate', 'user-soft-delete']);
});

test('require-near flags a Prisma call whose where lacks deletedAt: null, and accepts one that has it', async () => {
  const src = [
    'export const a = () => prisma.user.findMany({ where: { id } });',
    'export const b = () => prisma.user.findMany({ where: { id, deletedAt: null } });',
    'export const c = () => tx.user.findUnique({ where: { email } });',
    'export const d = () => prisma.user.findFirst({ where: { AND: [{ deletedAt: null }, { id }] } });',
    'export const e = () => prisma.user.findMany({ where: { ...filters } });',
    'export const f = () => prisma.user.findMany();',
    'export const g = () => prisma.post.findMany({ where: { id } });',
  ].join('\n');
  const result = await run1(CHECKS, { 'src/a.ts': src });
  assert.deepEqual(ids(result).filter(x => x.startsWith('user-soft-delete')), ['user-soft-delete@src/a.ts:1', 'user-soft-delete@src/a.ts:3', 'user-soft-delete@src/a.ts:6']);
});

test('require-near reads multi-line calls and reports the call line', async () => {
  const src = 'const x = await prisma.user.findMany({\n  where: {\n    id,\n  },\n});\n';
  const result = await run1(CHECKS, { 'src/b.ts': src });
  assert.deepEqual(ids(result), ['user-soft-delete@src/b.ts:1']);
});

test('forbid with an AST matcher ignores new Date(value) and strings or comments', async () => {
  const src = ['const a = new Date();', 'const b = new Date(value);', "const c = 'new Date()';", '// new Date()', 'const d = new Date( );'].join('\n');
  const result = await run1(CHECKS, { 'src/c.ts': src });
  assert.deepEqual(ids(result).filter(x => x.startsWith('date-only')), ['date-only@src/c.ts:1', 'date-only@src/c.ts:5']);
});

test('forbid with a regex skips comment lines and honours pullpilot-ignore', async () => {
  const src = ['console.log(1);', '// console.log(2)', 'console.log(3); // pullpilot-ignore no-console', '// pullpilot-ignore', 'console.log(4);', '// pullpilot-ignore other-rule', 'console.log(5);'].join('\n');
  const result = await run1(CHECKS, { 'src/d.ts': src });
  assert.deepEqual(ids(result).filter(x => x.startsWith('no-console')), ['no-console@src/d.ts:1', 'no-console@src/d.ts:7']);
});

test('regex matchers work in non-TypeScript files, with a near window', async () => {
  const text = `checks:
  - id: sql-soft
    severity: high
    message: SELECT from users needs deleted_at.
    files: ["**/*.sql"]
    match: { kind: require-near, pattern: "FROM users", require: "deleted_at IS NULL", window: 2 }
`;
  const sql = 'SELECT * FROM users\nWHERE deleted_at IS NULL;\n\nSELECT * FROM users\nWHERE id = 1;\n';
  assert.deepEqual(ids(await run1(text, { 'q.sql': sql })), ['sql-soft@q.sql:4']);
});

test('require-in-file reports line 1 when the pattern is missing and supports any/all', async () => {
  const files = { 'src/routes/a.ts': 'router.get("/", authenticate, h);', 'src/routes/b.ts': 'router.get("/", h);' };
  assert.deepEqual(ids(await run1(CHECKS, files)).filter(x => x.startsWith('route-auth')), ['route-auth@src/routes/b.ts:1']);
  const any = `checks:\n  - id: x\n    message: m\n    files: ["*.md"]\n    match: { kind: require-in-file, pattern: ["alpha", "beta"], mode: any }\n`;
  assert.equal((await run1(any, { 'a.md': 'beta' })).findings.length, 0);
  assert.equal((await run1(any, { 'a.md': 'gamma' })).findings.length, 1);
});

test('pair-with-test accepts an existing sibling or __tests__ file and flags a lone source file', async () => {
  const src = { 'src/services/a.ts': 'x', 'src/services/b.ts': 'x', 'src/services/c.ts': 'x' };
  const repo = [...Object.keys(src), 'src/services/a.test.ts', 'src/services/__tests__/b.test.ts', 'src/other/c.test.ts'];
  const result = await run1(CHECKS, src, { repo });
  assert.deepEqual(ids(result), ['needs-test@src/services/c.ts:1']);
});

test('pair-with-test need: changed requires the test to be in the change set', async () => {
  const text = `checks:\n  - id: t\n    message: m\n    files: ["src/**/*.ts"]\n    match: { kind: pair-with-test, need: changed }\n`;
  const repo = ['src/a.ts', 'src/a.test.ts'];
  assert.equal((await run1(text, { 'src/a.ts': 'x' }, { repo })).findings.length, 1);
  assert.equal((await run1(text, { 'src/a.ts': 'x', 'src/a.test.ts': 'y' }, { repo })).findings.length, 0);
});

test('changed-lines scope drops violations on untouched lines; scope file keeps them', async () => {
  const src = 'const a = new Date();\nconst b = 1;\nconst c = new Date();\n';
  const added = { 'src/e.ts': new Set([3]) };
  assert.deepEqual(ids(await run1(CHECKS, { 'src/e.ts': src }, { added })).filter(x => x.startsWith('date-only')), ['date-only@src/e.ts:3']);
  const wide = CHECKS.replace('match: { kind: forbid, new: Date, args: 0 }', 'match: { kind: forbid, new: Date, args: 0, scope: file }');
  assert.equal((await run1(wide, { 'src/e.ts': src }, { added })).findings.filter(f => f.ruleKeys[0] === 'date-only').length, 2);
});

test('disabled checks do not run and are counted', async () => {
  const text = CHECKS.replace('id: no-console\n    severity: low', 'id: no-console\n    enabled: false\n    severity: low');
  const result = await run1(text, { 'src/d.ts': 'console.log(1);' });
  assert.equal(result.findings.filter(f => f.ruleKeys[0] === 'no-console').length, 0);
  assert.equal(result.summary.checksDisabled, 1);
});

test('findings carry source rule-check, severity, rule key and file:line', async () => {
  const [f] = (await run1(CHECKS, { 'src/d.ts': 'console.log(1);' })).findings;
  assert.equal(f.source, 'rule-check');
  assert.deepEqual(f.sources, ['rule-check']);
  assert.equal(f.priority, 'LOW');
  assert.equal(f.lineNumber, 1);
  assert.match(f.issue, /^\[no-console\]/);
});

test('parseDiff reads added line numbers, deletions and new files', () => {
  const diff = ['diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts', '@@ -1,3 +1,4 @@', ' keep', '-gone', '+new1', '+new2', ' keep2',
    'diff --git a/y.ts b/y.ts', 'deleted file mode 100644', '--- a/y.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye'].join('\n');
  const files = checks.parseDiff(diff);
  assert.deepEqual([...files.get('x.ts').added], [2, 3]);
  assert.equal(files.has('y.ts'), false);
});

test('importRules drafts disabled checks from bullets and lists the rest', () => {
  const md = ['# Rules', '- Every User query must include `deletedAt: null`.', '- Never use `new Date()` for date-only columns.',
    '- Every route file must call `authenticate`.', '- Every new service needs a test.', '- Be kind in comments.'].join('\n');
  const out = checks.importRules(md, 'CLAUDE.md');
  assert.equal(out.drafted, 4);
  assert.equal(out.unmatched, 1);
  const parsed = checks.parseChecks(out.text);
  assert.deepEqual(parsed.checks.map(c => c.match.kind), ['require-near', 'forbid', 'require-in-file', 'pair-with-test']);
  assert.ok(parsed.checks.every(c => c.enabled === false));
  assert.match(out.text, /# - Be kind in comments/);
});

function repoWithChecks(t) {
  const dir = makeRepo(t, { 'src/services/old.ts': 'export const old = 1;\n', '.pullpilot/checks.yml': CHECKS });
  write(dir, { 'src/services/svc.ts': 'export const f = () => prisma.user.findMany({ where: { id } });\nexport const t = new Date();\n' });
  return dir;
}

test('pullpilot check exits 1 at or above --fail-on, prints file:line, and 0 below it', async t => {
  const dir = repoWithChecks(t);
  const high = await cli(t, dir, ['check']);
  assert.equal(high.code, 1);
  assert.match(high.out, /\[HIGH\] src\/services\/svc\.ts:1 · rule-check user-soft-delete/);
  assert.match(high.out, /\[MEDIUM\] src\/services\/svc\.ts:2 · rule-check date-only/);
  assert.match(high.out, /Failing: 1 at or above high/);
  assert.equal((await cli(t, dir, ['check', '--fail-on', 'critical'])).code, 0);
  assert.equal((await cli(t, dir, ['check', '--fail-on', 'low'])).code, 1);
  assert.equal((await cli(t, dir, ['check', '--fail-on', 'bogus'])).code, 2);
});

test('pullpilot check --json lists findings with source rule-check', async t => {
  const { code, out } = await cli(t, repoWithChecks(t), ['check', '--json']);
  assert.equal(code, 1);
  const data = JSON.parse(out);
  assert.ok(data.findings.length >= 2);
  assert.ok(data.findings.every(f => f.source === 'rule-check'));
  assert.equal(data.failOn, 'HIGH');
});

test('pullpilot check --staged reads the index, not the working tree', async t => {
  const dir = repoWithChecks(t);
  run(dir, ['add', 'src/services/svc.ts']);
  write(dir, { 'src/services/svc.ts': 'export const f = () => prisma.user.findMany({ where: { id, deletedAt: null } });\n' });
  const staged = await cli(t, dir, ['check', '--staged', '--fail-on', 'low']);
  assert.equal(staged.code, 1);
  assert.match(staged.out, /user-soft-delete/);
  assert.equal((await cli(t, dir, ['check', '--fail-on', 'high'])).code, 0);
});

test('pullpilot check --commit and --all work and a missing checks file passes', async t => {
  const dir = repoWithChecks(t);
  run(dir, ['add', '-A']); run(dir, ['commit', '-q', '-m', 'c']);
  assert.equal((await cli(t, dir, ['check', '--commit', 'HEAD'])).code, 1);
  assert.equal((await cli(t, dir, ['check', '--all', '--fail-on', 'critical'])).code, 0);
  const bare = makeRepo(t, { 'a.ts': 'x\n' });
  const result = await cli(t, bare, ['check']);
  assert.equal(result.code, 0);
  assert.match(result.out, /No checks file found/);
});

test('pullpilot check rejects bad flags and a broken checks file', async t => {
  const dir = repoWithChecks(t);
  assert.equal((await cli(t, dir, ['check', '--staged', '--all'])).code, 2);
  assert.equal((await cli(t, dir, ['scan', '--staged'])).code, 2); // review --staged is valid since the staged-hook feature
  write(dir, { '.pullpilot/checks.yml': 'checks: [{ id: a }]\n' });
  const broken = await cli(t, dir, ['check']);
  assert.equal(broken.code, 1);
  assert.match(broken.err, /checks\.yml: check "a"/);
});

test('review adds rule-check findings next to model findings and never changes the exit code', async t => {
  const dir = repoWithChecks(t);
  const calls = [];
  const provider = { analyzeCode: async diff => { calls.push(diff); return [{ filePath: 'src/services/svc.ts', lineNumber: 2, agentType: 'BUG', priority: 'HIGH', issue: 'model finding', suggestion: '' }]; } };
  const stdout = sink(), stderr = sink();
  const code = await main(['review', '--no-investigate'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
    cwd: dir, stdout, stderr, createProvider: () => provider });
  assert.equal(code, 0);
  assert.match(stdout.text(), /\[HIGH\] src\/services\/svc\.ts:1 · MAINTAINABILITY · rule check user-soft-delete, deterministic/);
  assert.match(stdout.text(), /model finding/);
  assert.match(stdout.text(), /^Rule checks: \d+ violations? from 5 deterministic checks/m);
  const json = JSON.parse((await (async () => {
    const out = sink();
    await main(['review', '--no-investigate', '--json'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
      cwd: dir, stdout: out, stderr: sink(), createProvider: () => provider });
    return out.text();
  })()));
  assert.ok(json.findings.some(f => f.source === 'rule-check' && f.lineNumber === 1));
  assert.equal(json.ruleChecks.file, '.pullpilot/checks.yml');
  // --no-checks leaves them out.
  const off = sink();
  await main(['review', '--no-investigate', '--no-checks'], { env: { PULLPILOT_CONFIG_DIR: tempConfigDir(t), PULLPILOT_PROVIDER: 'CLAUDE', PULLPILOT_API_KEY: 'test-key-not-real', REVIEW_LINTERS_ENABLED: 'false' },
    cwd: dir, stdout: off, stderr: sink(), createProvider: () => provider });
  assert.doesNotMatch(off.text(), /rule check/);
});

test('delegate review hands the agent pre-computed rule-check findings without a provider', async t => {
  const dir = repoWithChecks(t);
  const plan = JSON.parse((await cli(t, dir, ['delegate', 'review', '--json'])).out);
  assert.ok(plan.ruleChecks.violations >= 2);
  assert.ok(plan.groups.some(g => g.ruleCheckFindings > 0));
  const group = JSON.parse((await cli(t, dir, ['delegate', 'review', '--json', '--group', plan.groups[0].id])).out);
  assert.ok(group.group.ruleCheckFindings.length >= 2);
  assert.match(group.rules, /PRE-COMPUTED RULE-CHECK FINDINGS/);
  assert.match(group.rules, /src\/services\/svc\.ts:1 \(user-soft-delete\)/);
  const text = (await cli(t, dir, ['delegate', 'review'])).out;
  assert.match(text, /^Rule checks: \d+ violations?/m);
});

test('checks import prints a draft file without calling a model', async t => {
  const dir = makeRepo(t, { 'CLAUDE.md': '- Every User query must include `deletedAt: null`.\n- Never use `new Date()` for dates.\n- Keep it short.\n' });
  const { code, out, err } = await cli(t, dir, ['checks', 'import', 'CLAUDE.md']);
  assert.equal(code, 0);
  assert.match(out, /kind: require-near/);
  assert.match(out, /enabled: false/);
  assert.match(err, /2 draft check\(s\) from 3 bullet\(s\); 1 not pattern-matchable/);
  assert.equal((await cli(t, dir, ['checks', 'import', 'missing.md'])).code, 2);
  assert.equal((await cli(t, dir, ['checks', 'nope'])).code, 2);
});
