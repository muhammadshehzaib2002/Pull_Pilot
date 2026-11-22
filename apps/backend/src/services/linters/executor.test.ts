import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { buildArgs, createLocalExecutor, toolEnvironment } from './executor';
import { LINTER_TOOLS, linterById } from './registry';
import type { LinterTool } from './types';

/** Uses the Node binary running the tests as a stand-in tool: real processes, no network. */
const nodeTool = (script: string, over: Partial<LinterTool> = {}): LinterTool => ({
  id: 'node-probe', name: 'Node probe', kind: 'QUALITY', languages: ['test'], version: '1', licence: 'MIT',
  match: { extensions: ['.py'] }, bin: process.execPath, args: ['-e', script, '{files}'], output: { from: 'stdout' },
  parse: () => [], ...over,
});
const executor = createLocalExecutor({ configDir: '/opt/configs' });
const run = (tool: LinterTool, files: Array<[string, string]> = [['app/a.py', 'x = 1\n']], timeoutMs = 15_000) =>
  executor({ tool, files, timeoutMs });

describe('argument building', () => {
  const dirs = { src: '/s', out: '/o', config: '/c' };

  it('expands only framework placeholders and prefixes every file with ./', () => {
    const tool = nodeTool('', { args: ['--x={out}/r.sarif', '{config}/cfg', '{files}', '{src}', '{{json .}}'] });
    expect(buildArgs(tool, dirs, ['--rcfile=evil.py', '-n.py'])).toEqual(['--x=/o/r.sarif', '/c/cfg', './--rcfile=evil.py', './-n.py', '/s', '{{json .}}']);
  });

  it('builds every registered tool from fixed strings only', () => {
    for (const tool of LINTER_TOOLS) {
      const args = buildArgs(tool, dirs, ['a.py']);
      // Every argument is a literal from the registry after placeholder expansion; no repository text is involved
      // except the framework's own "./"-prefixed file list.
      const literals = tool.args.flatMap(arg => arg === '{files}' ? ['./a.py'] : arg === '{file}' ? ['./'] : [arg.replace(/\{(src|out|config|file)\}/g, (_, k) => ({ src: '/s', out: '/o', config: '/c', file: '' } as any)[k])]);
      expect(args).toEqual(literals);
      for (const arg of args) expect(arg.startsWith('./') || !/^\.\.\//.test(arg)).toBe(true);
      expect(tool.bin).toMatch(/^[a-z][a-z0-9-]*$/);
    }
  });

  it('turns off network-reaching features in the fixed arguments', () => {
    expect(linterById('trufflehog')!.args).toEqual(expect.arrayContaining(['--no-verification', '--no-update']));
    expect(linterById('detect-secrets')!.args).toContain('--no-verify');
    expect(linterById('zizmor')!.args).toContain('--offline');
    expect(linterById('kics')!.args).toContain('--disable-full-descriptions');
    expect(linterById('trivy-config')!.args).toContain('--skip-check-update');
    expect(linterById('checkov')!.args).toEqual(expect.arrayContaining(['--skip-download', '--skip-results-upload']));
    expect(linterById('gitleaks')!.args).toContain('--redact');
    expect(linterById('gosec')!.env).toMatchObject({ GOPROXY: 'off', GOTOOLCHAIN: 'local', CGO_ENABLED: '0' });
  });

  it('points tools that would discover repository configs at bundled ones or disables discovery', () => {
    const configured: Record<string, string> = {
      eslint: '--config', pylint: '--rcfile={config}/pylintrc', mypy: '--config-file={config}/mypy.ini', rubocop: '-c', ruff: '--isolated',
      shellcheck: '--norc', sqlfluff: '--ignore-local-config', typos: '--isolated', phpstan: '--configuration={config}/phpstan.neon',
      phpcs: '--standard=PSR12', tflint: '--config={config}/tflint.hcl', checkov: '--config-file', yamllint: '-c', markdownlint: '--config',
    };
    for (const [id, flag] of Object.entries(configured)) expect(linterById(id)!.args).toContain(flag);
  });
});

describe('environment', () => {
  it('passes none of the worker secrets and points HOME and proxies into the sandbox', () => {
    const env = toolEnvironment(linterById('gosec')!, { src: '/s', out: '/o', config: '/c' },
      { PATH: '/usr/bin', DATABASE_URL: 'postgres://u:p@db', ENCRYPTION_KEY: 'k', GITHUB_APP_PRIVATE_KEY_PATH: '/run/secrets/x', OPENAI_API_KEY: 'sk-1', JWT_SECRET: 'j' });
    expect(env.PATH).toBe('/usr/bin');
    for (const key of ['DATABASE_URL', 'ENCRYPTION_KEY', 'GITHUB_APP_PRIVATE_KEY_PATH', 'OPENAI_API_KEY', 'JWT_SECRET']) expect(env[key]).toBeUndefined();
    expect(env.HOME).toMatch(/home$/);
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:9');
    expect(env.GOPATH).toBe('/o/gopath');
  });
});

describe('local executor (real processes)', () => {
  it('runs in a temp directory containing only the selected files, then removes it', async () => {
    const tool = nodeTool(`const fs=require('fs');console.log(JSON.stringify({cwd:process.cwd(),files:fs.readdirSync('.',{recursive:true}).sort(),args:process.argv.slice(1),secret:process.env.DATABASE_URL??null}))`);
    process.env.DATABASE_URL = 'postgres://should-not-leak';
    const [result] = await run(tool, [['app/a.py', 'x = 1\n'], ['b.py', 'y = 2\n']]);
    delete process.env.DATABASE_URL;
    expect(result.status).toBe('OK');
    const report = JSON.parse(result.report);
    expect(report.files.map((f: string) => f.replace(/\\/g, '/'))).toEqual(['app', 'app/a.py', 'b.py']);
    expect(report.args).toEqual(['./app/a.py', './b.py']);
    expect(report.secret).toBeNull();
    expect(result.root.replace(/\\/g, '/')).toContain('aipr-lint-');
    expect(existsSync(report.cwd)).toBe(false);
  });

  it('writes framework setup files but never overwrites a selected file', async () => {
    const tool = nodeTool(`console.log(require('fs').readFileSync('go.mod','utf8'))`, { setupFiles: { 'go.mod': 'module pullpilot.invalid/scan\n' } });
    expect((await run(tool))[0].report).toContain('pullpilot.invalid');
  });

  it('reads the report from stderr or from a fixed output file when configured', async () => {
    const stderr = nodeTool(`console.error('to-stderr');console.log('to-stdout')`, { output: { from: 'stderr' } });
    expect((await run(stderr))[0].report.trim()).toBe('to-stderr');
    const file = nodeTool(`require('fs').writeFileSync(process.argv[1],'from-file')`, { args: ['-e', `require('fs').writeFileSync(process.argv[1],'from-file')`, '{out}/r.json'], output: { from: 'file', name: 'r.json' } });
    expect((await run(file))[0].report).toBe('from-file');
  });

  it('reports a missing binary as MISSING', async () => {
    expect((await run(nodeTool('', { bin: 'pullpilot-definitely-not-installed-tool' })))[0].status).toBe('MISSING');
  });

  it('kills a tool that runs past its timeout', async () => {
    const started = Date.now();
    const [result] = await run(nodeTool('setInterval(()=>{},1000)'), undefined, 800);
    expect(result.status).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('kills a tool whose output exceeds the cap', async () => {
    const small = createLocalExecutor({ configDir: '/c', maxOutputBytes: 10_000 });
    const [result] = await small({ tool: nodeTool(`process.stdout.write('x'.repeat(200000))`), files: [['a.py', 'x']], timeoutMs: 15_000 });
    expect(result.status).toBe('OUTPUT_LIMIT');
  });

  it('stops on abort', async () => {
    const controller = new AbortController();
    const pending = executor({ tool: nodeTool('setInterval(()=>{},1000)'), files: [['a.py', 'x']], timeoutMs: 15_000, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    expect((await pending)[0].status).toBe('ABORTED');
  });

  it('runs per-file tools once per file with {file}', async () => {
    const tool = nodeTool('', { perFile: true, args: ['-e', 'console.log(process.argv[1])', '{file}'] });
    const results = await run(tool, [['a.py', 'x'], ['b.py', 'y']]);
    expect(results.map(r => r.report.trim())).toEqual(['./a.py', './b.py']);
  });

  it('wraps tools in prlimit when asked, without a shell', async () => {
    const spawnImpl = vi.fn(() => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }); });
    const limited = createLocalExecutor({ configDir: '/c', prlimit: true, spawnImpl: spawnImpl as any });
    const [result] = await limited({ tool: linterById('ruff')!, files: [['a.py', 'x']], timeoutMs: 30_000 });
    expect(result.status).toBe('MISSING');
    const [command, argv, options] = (spawnImpl.mock.calls[0] as unknown) as [string, string[], { shell: boolean }];
    expect(command).toBe('prlimit');
    expect(argv.slice(0, 4)).toEqual(['--cpu=30', `--fsize=${8 * 1024 * 1024 * 4}`, '--nofile=1024', '--']);
    expect(argv[4]).toBe('ruff');
    expect(options.shell).toBe(false);
  });
});
