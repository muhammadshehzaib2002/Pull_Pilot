import { describe, expect, it, vi } from 'vitest';
import { runLinters, interpret, changedLines, capFindings, mergeAcrossTools, LINTER_RESULT_LIMITS } from './run-linters';
import { LINTER_TOOLS, linterById } from './registry';
import { selectTools, prepareLinterFiles, isLinterCandidatePath, isSafeLinterPath } from './select';
import type { LinterExecutor, LinterFinding, LinterTool, ToolExecResult } from './types';

const ROOT = '/tmp/aipr-lint-X/src';
const diffFor = (path: string, lines: string[], startAt = 1) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +${startAt},${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}\n`;

/** A tool that reports whatever the test supplies, with ruff's JSON shape. */
const fakeTool = (over: Partial<LinterTool> = {}): LinterTool => ({
  id: 'fake', name: 'Fake', kind: 'QUALITY', languages: ['Python'], version: '1', licence: 'MIT',
  match: { extensions: ['.py'] }, bin: 'fake', args: ['.'], output: { from: 'stdout' }, okExitCodes: [0, 1],
  parse: linterById('ruff')!.parse, ...over,
});
const ruffReport = (items: Array<{ file: string; row: number; code?: string }>) =>
  JSON.stringify(items.map(i => ({ code: i.code ?? 'F821', filename: `${ROOT}/${i.file}`, location: { row: i.row }, message: 'Undefined name `x`' })));
const ok = (report: string, exitCode = 0): ToolExecResult[] => [{ status: 'OK', exitCode, report, root: ROOT }];
const executorReturning = (results: ToolExecResult[]): LinterExecutor => vi.fn(async () => results);

describe('tool selection', () => {
  const files = new Map([
    ['app/main.py', 'print(1)\n'], ['web/index.ts', 'export {}\n'], ['Dockerfile', 'FROM node:22\n'],
    ['.github/workflows/ci.yml', 'on: push\njobs: {}\n'], ['k8s/deploy.yaml', 'apiVersion: apps/v1\nkind: Deployment\n'],
    ['config/app.yml', 'port: 1\n'], ['scripts/run.sh', 'echo hi\n'], ['db/migrations/001.sql', 'select 1;\n'],
  ]);
  const ids = (paths: string[]) => selectTools(LINTER_TOOLS, new Map(paths.map(p => [p, files.get(p)!]))).map(s => s.tool.id).sort();

  it('picks only tools whose languages appear in the change', () => {
    expect(ids(['app/main.py'])).toEqual(['bandit', 'detect-secrets', 'gitleaks', 'mypy', 'pylint', 'ruff', 'trufflehog', 'typos']);
    expect(ids(['web/index.ts'])).toEqual(['biome', 'detect-secrets', 'eslint', 'gitleaks', 'njsscan', 'oxlint', 'trufflehog', 'typos']);
    expect(ids(['scripts/run.sh'])).toEqual(['detect-secrets', 'gitleaks', 'shellcheck', 'trufflehog', 'typos']);
  });

  it('uses content tests for Kubernetes and CloudFormation YAML and path tests for workflows and migrations', () => {
    expect(ids(['k8s/deploy.yaml'])).toContain('kube-linter');
    expect(ids(['config/app.yml'])).not.toContain('kube-linter');
    expect(ids(['config/app.yml'])).not.toContain('cfn-lint');
    expect(ids(['.github/workflows/ci.yml'])).toEqual(expect.arrayContaining(['actionlint', 'zizmor', 'yamllint', 'checkov']));
    expect(ids(['Dockerfile'])).toEqual(expect.arrayContaining(['hadolint', 'checkov', 'trivy-config', 'kics']));
    expect(ids(['db/migrations/001.sql'])).toEqual(expect.arrayContaining(['squawk', 'sqlfluff']));
    expect(selectTools(LINTER_TOOLS, new Map([['queries/report.sql', 'select 1;']])).map(s => s.tool.id)).not.toContain('squawk');
  });

  it('never gives a tool configuration file to any tool', () => {
    const configs = ['.eslintrc.js', 'eslint.config.mjs', '.pylintrc', 'pyproject.toml', '.rubocop.yml', 'phpstan.neon', '.checkov.yaml',
      '.gitleaks.toml', '.sqlfluff', 'prisma.config.ts', '.markdownlint.cjs', '.tflint.hcl', 'setup.py', 'conftest.py', 'package.json'];
    const selected = selectTools(LINTER_TOOLS, new Map(configs.map(c => [`sub/${c}`, 'x = 1\n'])));
    expect(selected.flatMap(s => s.files.map(([p]) => p))).toEqual([]);
    for (const c of configs) expect(isLinterCandidatePath(LINTER_TOOLS, c)).toBe(false);
  });

  it('rejects unsafe file names and caps files and sizes', () => {
    for (const bad of ['--rcfile=evil.py', '../x.py', '/abs.py', 'a/../b.py', 'a\\b.py', 'ünï.py', 'x;rm.py', 'a/$(id).py', 'node_modules/x.js', 'a/ b.py'])
      expect(isSafeLinterPath(bad)).toBe(false);
    for (const good of ['.github/workflows/ci.yml', 'src/a-b_c@1+2.py', '-leading-dash.py', 'docs/with space.md']) expect(isSafeLinterPath(good)).toBe(true);
    const many = new Map(Array.from({ length: 70 }, (_, i) => [`f${i}.py`, 'x = 1\n']));
    many.set('big.py', 'x'.repeat(300_000));
    many.set('bin.py', 'a\u0000b');
    const prepared = prepareLinterFiles(many);
    expect(prepared.files.size).toBe(60);
    expect(prepared.skipped).toBe(12);
  });
});

describe('runLinters', () => {
  const files = new Map([['app/main.py', 'a\nb\nc\nd\n']]);
  const diff = diffFor('app/main.py', ['c', 'd'], 3);

  it('keeps results on added lines and drops those on unchanged lines', async () => {
    const executor = executorReturning(ok(ruffReport([{ file: 'app/main.py', row: 1 }, { file: 'app/main.py', row: 3 }, { file: 'app/main.py', row: 4 }]), 1));
    const out = await runLinters({ files, diff, executor, tools: [fakeTool()] });
    expect(out.findings.map(f => f.lineNumber)).toEqual([3, 4]);
    expect(out.findings[0]).toMatchObject({ source: 'LINTER', toolId: 'fake', ruleKey: 'linter:fake:F821', filePath: 'app/main.py', agentType: 'BUG' });
    expect(out.coverage.tools[0]).toMatchObject({ id: 'fake', status: 'RAN', findings: 2, unchangedLine: 1, files: 1 });
    expect(out.coverage.status).toBe('COMPLETE');
  });

  it('marks whole-file results and keeps them out of inline placement', async () => {
    const executor = executorReturning(ok(JSON.stringify([{ code: 'E902', filename: 'app/main.py', location: null, message: 'unreadable' }])));
    const out = await runLinters({ files, diff, executor, tools: [fakeTool()] });
    expect(out.findings).toEqual([expect.objectContaining({ lineNumber: 0, fileLevel: true, issue: expect.stringMatching(/^Whole file: /) })]);
  });

  it('drops results for files the tool was not given', async () => {
    const executor = executorReturning(ok(ruffReport([{ file: 'other/secret.py', row: 3 }])));
    const out = await runLinters({ files, diff, executor, tools: [fakeTool()] });
    expect(out.findings).toEqual([]);
  });

  it.each([
    ['MISSING', 'SKIPPED', 'NOT_INSTALLED'], ['TIMEOUT', 'FAILED', 'TIMEOUT'], ['OUTPUT_LIMIT', 'FAILED', 'OUTPUT_LIMIT'],
    ['SPAWN_ERROR', 'FAILED', 'SPAWN_ERROR'], ['UNAVAILABLE', 'FAILED', 'RUNNER_UNAVAILABLE'], ['ABORTED', 'FAILED', 'ABORTED'],
  ] as const)('a %s run is %s (%s), never a clean run', async (status, rowStatus, reason) => {
    const out = await runLinters({ files, diff, executor: executorReturning([{ status, exitCode: -1, report: '', root: ROOT }]), tools: [fakeTool()] });
    expect(out.coverage.tools[0]).toMatchObject({ status: rowStatus, reason, findings: 0 });
    expect(out.coverage.status).toBe('PARTIAL');
  });

  it('treats an unexpected exit code, unparsable output and empty output as failures', async () => {
    const crash = await runLinters({ files, diff, executor: executorReturning(ok(ruffReport([]), 2)), tools: [fakeTool()] });
    expect(crash.coverage.tools[0]).toMatchObject({ status: 'FAILED', reason: 'EXIT_CODE' });
    const garbage = await runLinters({ files, diff, executor: executorReturning(ok('Segmentation fault')), tools: [fakeTool()] });
    expect(garbage.coverage.tools[0]).toMatchObject({ status: 'FAILED', reason: 'UNPARSABLE_OUTPUT' });
    const empty = await runLinters({ files, diff, executor: executorReturning(ok('')), tools: [fakeTool()] });
    expect(empty.coverage.tools[0]).toMatchObject({ status: 'FAILED', reason: 'UNPARSABLE_OUTPUT' });
    const thrown = await runLinters({ files, diff, executor: vi.fn(async () => { throw new Error('boom'); }), tools: [fakeTool()] });
    expect(thrown.coverage.tools[0]).toMatchObject({ status: 'FAILED', reason: 'SPAWN_ERROR' });
  });

  it('accepts empty output only from tools that print nothing when clean', async () => {
    const out = await runLinters({ files, diff, executor: executorReturning(ok('')), tools: [fakeTool({ emptyOutputOk: true })] });
    expect(out.coverage.tools[0]).toMatchObject({ status: 'RAN', findings: 0 });
  });

  it('honours the repository opt-outs and the hosted-only flag', async () => {
    const executor = executorReturning(ok(ruffReport([])));
    const disabledAll = await runLinters({ files, diff, executor, tools: [fakeTool()], config: { enabled: false, disabled: [] } });
    expect(disabledAll.coverage).toEqual({ version: 1, status: 'DISABLED', disabledBy: 'REPOSITORY', tools: [], skippedFiles: 0 });
    const one = await runLinters({ files, diff, executor, tools: [fakeTool(), fakeTool({ id: 'other', name: 'Other' })], config: { enabled: true, disabled: ['fake'] } });
    expect(one.coverage.tools).toEqual([expect.objectContaining({ id: 'fake', status: 'SKIPPED', reason: 'DISABLED_BY_CONFIG' }), expect.objectContaining({ id: 'other', status: 'RAN' })]);
    expect(one.coverage.status).toBe('COMPLETE');
    expect(executor).toHaveBeenCalledTimes(1);
    const local = await runLinters({ files, diff, executor, tools: [fakeTool({ local: false })], mode: 'local' });
    expect(local.coverage.tools[0]).toMatchObject({ status: 'SKIPPED', reason: 'HOSTED_ONLY' });
  });

  it('reports NOT_APPLICABLE when no tool handles the changed files', async () => {
    const out = await runLinters({ files: new Map([['image.bin.txt2', 'x']]), diff: '', executor: executorReturning([]), tools: [fakeTool()] });
    expect(out.coverage.status).toBe('NOT_APPLICABLE');
  });

  it('stops starting tools when the time budget is spent and passes a shortened timeout', async () => {
    let clock = 0;
    const executor: LinterExecutor = vi.fn(async request => { clock += 50_000; expect(request.timeoutMs).toBeLessThanOrEqual(60_000); return ok(ruffReport([])); });
    const out = await runLinters({ files, diff, executor, now: () => clock, budgetMs: 60_000, concurrency: 1,
      tools: [fakeTool({ id: 'a' }), fakeTool({ id: 'b' }), fakeTool({ id: 'c' })] });
    expect(out.coverage.tools.map(t => [t.id, t.status, t.reason])).toEqual([['a', 'RAN', undefined], ['b', 'RAN', undefined], ['c', 'SKIPPED', 'TIME_BUDGET']]);
    expect((executor as any).mock.calls[1][0].timeoutMs).toBe(10_000);
  });

  it('caps findings per rule, per tool and in total, and records the truncation', async () => {
    const big = new Map([['app/main.py', Array.from({ length: 200 }, () => 'x').join('\n')]]);
    const bigDiff = diffFor('app/main.py', Array.from({ length: 200 }, () => 'x'));
    const report = ruffReport(Array.from({ length: 40 }, (_, i) => ({ file: 'app/main.py', row: i + 1, code: `R${i % 4}` })));
    const tools = Array.from({ length: 4 }, (_, i) => fakeTool({ id: `t${i}`, kind: i % 2 ? 'SECURITY' : 'QUALITY' }));
    const out = await runLinters({ files: big, diff: bigDiff, executor: executorReturning(ok(report)), tools });
    for (const row of out.coverage.tools) expect(row.findings + (row.truncated ?? 0)).toBe(40);
    expect(out.coverage.tools[0]).toMatchObject({ findings: LINTER_RESULT_LIMITS.perTool, truncated: 15 });
    expect(out.findings.length).toBeLessThanOrEqual(LINTER_RESULT_LIMITS.total);
  });

  it('folds several tools flagging the same line into one finding with every rule key', async () => {
    const report = ruffReport([{ file: 'app/main.py', row: 3 }]);
    const out = await runLinters({ files, diff, executor: executorReturning(ok(report)), tools: [fakeTool({ id: 'a' }), fakeTool({ id: 'b' })] });
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0].ruleKeys).toEqual(['linter:a:F821', 'linter:b:F821']);
  });

  it('never sends a disabled or unselected tool any file', async () => {
    const executor = executorReturning(ok(ruffReport([])));
    await runLinters({ files: new Map([['a.py', 'x'], ['b.go', 'package b']]), diff: diffFor('a.py', ['x']) + diffFor('b.go', ['package b']),
      executor, tools: [fakeTool(), fakeTool({ id: 'go', match: { extensions: ['.go'] } })], config: { enabled: true, disabled: ['go'] } });
    expect((executor as any).mock.calls.map((c: any) => [c[0].tool.id, c[0].files.map((f: any) => f[0])])).toEqual([['fake', ['a.py']]]);
  });
});

describe('helpers', () => {
  it('interprets per-file runs as failed when any run failed', () => {
    const tool = fakeTool({ perFile: true, emptyOutputOk: true });
    expect(interpret(tool, [...ok(''), { status: 'TIMEOUT', exitCode: -1, report: '', root: ROOT }])).toEqual({ status: 'FAILED', reason: 'TIMEOUT' });
    expect(interpret(tool, [])).toEqual({ status: 'FAILED', reason: 'SPAWN_ERROR' });
  });

  it('collects added lines for every changed file, including deletion-only files', () => {
    const map = changedLines(diffFor('a.py', ['x', 'y'], 5) + 'diff --git a/b.py b/b.py\n--- a/b.py\n+++ b/b.py\n@@ -1,1 +1,0 @@\n-gone\n');
    expect([...map.get('a.py')!]).toEqual([5, 6]);
    expect(map.get('b.py')!.size).toBe(0);
  });

  it('caps and merges deterministically', () => {
    const finding = (n: number, rule = 'r'): LinterFinding => ({ filePath: 'a.py', lineNumber: n, agentType: 'BUG', priority: 'LOW', issue: 'i', suggestion: 's',
      source: 'LINTER', ruleKey: `linter:t:${rule}`, toolId: 't' });
    expect(capFindings(Array.from({ length: 12 }, (_, i) => finding(i + 1))).dropped).toBe(2);
    const merged = mergeAcrossTools([finding(1), { ...finding(1), agentType: 'SECURITY', priority: 'HIGH' }, finding(2)]);
    expect(merged.map(f => [f.lineNumber, f.agentType])).toEqual([[1, 'SECURITY'], [1, 'BUG'], [2, 'BUG']]);
  });
});
