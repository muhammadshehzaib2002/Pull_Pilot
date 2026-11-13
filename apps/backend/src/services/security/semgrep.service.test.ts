import { describe, it, expect, vi } from 'vitest';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { runSemgrep, type SemgrepRunner } from './semgrep.service';

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }));
vi.mock('child_process', () => ({ execFile: execFileMock }));

const VALID_OUTPUT = JSON.stringify({
  results: [
    {
      check_id: 'javascript.lang.security.audit.sqli',
      path: 'src/app.js',
      start: { line: 12 },
      extra: { message: 'Possible SQL injection', metadata: { severity: 'HIGH' } },
    },
    {
      check_id: 'generic.secrets.hardcoded',
      path: './src/keys.ts',
      start: { line: 3 },
      extra: { severity: 'ERROR' },
    },
  ],
});

function runnerReturning(stdout: string, missing = false): SemgrepRunner {
  return async () => ({ stdout, stderr: '', exitCode: missing ? -1 : 0, missing });
}

async function collectFiles(root: string, base = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(root, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await collectFiles(root, rel)));
    else out.push(rel);
  }
  return out;
}

describe('runSemgrep', () => {
  it('normalises Semgrep results into SAST findings', async () => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: runnerReturning(VALID_OUTPUT),
    });

    expect(result.degraded).toBe(false);
    expect(result.findings).toHaveLength(2);

    const sqli = result.findings.find((f) => f.ruleKey.includes('sqli'))!;
    expect(sqli.filePath).toBe('src/app.js');
    expect(sqli.lineNumber).toBe(12);
    expect(sqli.priority).toBe('HIGH');
    expect(sqli.source).toBe('SAST');
    expect(sqli.agentType).toBe('SECURITY');
    expect(sqli.issue).toContain('Possible SQL injection');

    const generic = result.findings.find((f) => f.ruleKey.includes('hardcoded'))!;
    // A leading "./" is stripped and ERROR maps to HIGH.
    expect(generic.filePath).toBe('src/keys.ts');
    expect(generic.priority).toBe('HIGH');
  });

  it('reports a degraded run when the binary is missing', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: runnerReturning('', true),
    });
    expect(result.findings).toEqual([]);
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain('binary not found');
    log.mockRestore();
  });

  it('reports a degraded run for unparsable output', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: runnerReturning('not json at all'),
    });
    expect(result.findings).toEqual([]);
    expect(result.degraded).toBe(true);
    warn.mockRestore();
  });

  it('recovers JSON printed after a banner', async () => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: runnerReturning(`Scanning...\n${VALID_OUTPUT}\nDone.`),
    });
    expect(result.findings).toHaveLength(2);
  });

  it('returns a clean, non-degraded result for a clean run', async () => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: runnerReturning('{"results":[]}'),
    });
    expect(result.findings).toEqual([]);
    expect(result.degraded).toBe(false);
  });

  it.each([2, 3, 4, 5, 7, 8, 13, -1])('reports an error exit %i as degraded even with clean JSON', async exitCode => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: async () => ({ stdout: '{"results":[],"errors":[]}', stderr: '', exitCode }),
    });
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain(`exited with code ${exitCode}`);
    expect(result.findings).toEqual([]);
  });

  it('accepts the findings-only exit code without treating findings as a scanner failure', async () => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: async () => ({ stdout: VALID_OUTPUT, stderr: '', exitCode: 1 }),
    });
    expect(result.degraded).toBe(false);
    expect(result.findings).toHaveLength(2);
  });

  it('does not treat exit 1 without findings as a clean successful scan', async () => {
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: async () => ({ stdout: '{"results":[]}', stderr: '', exitCode: 1 }),
    });
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain('without usable findings');
  });

  it.each([0, 2])('preserves partial findings with errors on exit %i without exposing diagnostics', async exitCode => {
    const output = { ...JSON.parse(VALID_OUTPUT), errors: [{ message: 'private-source secret-token', code: 3 }] };
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: async () => ({ stdout: JSON.stringify(output), stderr: 'private-stderr', exitCode }),
    });
    expect(result.degraded).toBe(true);
    expect(result.findings).toHaveLength(2);
    expect(result.reason).toContain('1 scan error(s)');
    expect(result.reason).not.toMatch(/private-|secret-token/);
  });

  it.each(['null', '[]', 'true', '{}', '{"errors":[]}', '{"results":{}}', '{"results":null}', '{"results":[null]}'])
    ('rejects a malformed JSON report: %s', async stdout => {
      const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]), runner: runnerReturning(stdout) });
      expect(result.degraded).toBe(true);
      expect(result.findings).toEqual([]);
    });

  it('keeps valid results when another finding is malformed', async () => {
    const output = JSON.parse(VALID_OUTPUT);
    output.results.push(null, { check_id: 'invalid', path: 'src/app.js', start: { line: -1 } },
      { ...output.results[0], extra: { message: { unexpected: true } } });
    const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]), runner: runnerReturning(JSON.stringify(output)) });
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain('malformed findings');
    expect(result.findings).toHaveLength(2);
  });

  it('accepts arbitrary rule metadata without dropping a valid finding', async () => {
    const output = JSON.parse(VALID_OUTPUT);
    output.results[0].extra.metadata = { description: { custom: 'rule metadata' }, severity: null };
    output.results[0].extra.severity = 'ERROR';
    const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]), runner: runnerReturning(JSON.stringify(output)) });
    expect(result.degraded).toBe(false);
    expect(result.findings).toHaveLength(2);
    expect(result.findings[0].priority).toBe('HIGH');
    expect(result.findings[0].issue).toContain('Possible SQL injection');
  });

  it.each([
    ['errors', {}], ['skipped_rules', {}], ['skipped_rules', [{ rule_id: 'invalid-rule' }]],
  ])('discloses incomplete coverage from %s metadata', async (field, value) => {
    const output = { ...JSON.parse(VALID_OUTPUT), [String(field)]: value };
    const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]), runner: runnerReturning(JSON.stringify(output)) });
    expect(result.degraded).toBe(true);
    expect(result.findings).toHaveLength(2);
    expect(result.reason).toMatch(/invalid .* field|skipped rule/);
  });

  it.each([
    [{ killed: true, signal: 'SIGTERM', code: 1 }, 'timed out or was interrupted'],
    [{ signal: 'SIGKILL', code: 1 }, 'timed out or was interrupted'],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }, 'output exceeded'],
    [{ code: 'EACCES' }, 'could not run'],
    [{}, 'could not run'],
  ])('the default runner preserves process failures even with usable partial output: %j', async (error, reason) => {
    execFileMock.mockImplementationOnce((_bin, _args, _options, callback) => {
      callback(error, VALID_OUTPUT, 'private-stderr');
    });
    const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]) });
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain(reason);
    expect(result.reason).not.toContain('private-stderr');
    expect(result.findings).toHaveLength(2);
  });

  it('the default runner accepts a real findings-only exit without inventing a process failure', async () => {
    execFileMock.mockImplementationOnce((_bin, _args, _options, callback) => {
      callback({ code: 1 }, VALID_OUTPUT, '');
    });
    const result = await runSemgrep({ files: new Map([['src/app.js', 'x']]) });
    expect(result.degraded).toBe(false);
    expect(result.findings).toHaveLength(2);
  });

  it('reports a degraded run when there are no files to scan', async () => {
    const result = await runSemgrep({ files: new Map(), runner: runnerReturning(VALID_OUTPUT) });
    expect(result.findings).toEqual([]);
    expect(result.degraded).toBe(true);
    expect(result.reason).toContain('no scannable');
  });

  it('refuses to materialise unsafe paths', async () => {
    let written: string[] = [];
    const runner: SemgrepRunner = async (_args, cwd) => {
      written = await collectFiles(cwd);
      return { stdout: '{"results":[]}', stderr: '', exitCode: 0 };
    };

    await runSemgrep({
      files: new Map([
        ['src/ok.js', 'ok'],
        ['../escape.js', 'malicious'],
        ['/etc/passwd', 'malicious'],
      ]),
      runner,
    });

    expect(written).toEqual(['src/ok.js']);
  });

  it('writes file contents into the scan directory', async () => {
    let seen: string | null = null;
    const runner: SemgrepRunner = async (_args, cwd) => {
      seen = await readFile(join(cwd, 'src/app.js'), 'utf8');
      return { stdout: '{"results":[]}', stderr: '', exitCode: 0 };
    };

    await runSemgrep({
      files: new Map([['src/app.js', 'const secret = 42;']]),
      runner,
    });

    expect(seen).toBe('const secret = 42;');
  });

  it('reports a degraded run when the runner throws instead of failing the review', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await runSemgrep({
      files: new Map([['src/app.js', 'const x = 1;']]),
      runner: async () => {
        throw new Error('spawn failed');
      },
    });
    expect(result.findings).toEqual([]);
    expect(result.degraded).toBe(true);
    expect(result.reason).toBe('semgrep pass failed');
    warn.mockRestore();
  });
});
