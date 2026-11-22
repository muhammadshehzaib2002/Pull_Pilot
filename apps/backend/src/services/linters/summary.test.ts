import { describe, expect, it } from 'vitest';
import { linterSummaryLine } from './summary';
import type { LinterToolCoverage } from './types';

const tool = (over: Partial<LinterToolCoverage>): LinterToolCoverage => ({ id: 'ruff', name: 'Ruff', kind: 'QUALITY', status: 'RAN', files: 1, findings: 0, ...over });

describe('linter summary line', () => {
  it('is absent for reviews from before linters existed', () => {
    expect(linterSummaryLine(undefined, 0)).toBeNull();
  });

  it('names every tool that did not run and never calls that clean', () => {
    const line = linterSummaryLine({ version: 1, status: 'PARTIAL', skippedFiles: 0, tools: [
      tool({ findings: 2, truncated: 3 }), tool({ id: 'bandit', kind: 'SECURITY' }),
      tool({ id: 'pylint', status: 'FAILED', reason: 'TIMEOUT' }), tool({ id: 'mypy', status: 'SKIPPED', reason: 'NOT_INSTALLED' }),
    ] }, 2)!;
    expect(line).toBe('- **Linters & SAST tools**: 2 of 4 applicable tools ran (1 security, 1 quality); 2 finding(s) on changed lines (3 more over the result cap); '
      + '1 skipped, 1 failed: pylint (timed out), mypy (not installed). A skipped or failed tool is not a clean result.');
  });

  it('says when linters are off or nothing applies', () => {
    expect(linterSummaryLine({ version: 1, status: 'DISABLED', disabledBy: 'OPERATOR', tools: [], skippedFiles: 0 }, 0)).toContain('disabled by the operator');
    expect(linterSummaryLine({ version: 1, status: 'DISABLED', disabledBy: 'REPOSITORY', tools: [], skippedFiles: 0 }, 0)).toContain('disabled in `.aipr.yml`');
    expect(linterSummaryLine({ version: 1, status: 'NOT_APPLICABLE', tools: [], skippedFiles: 0 }, 0)).toContain('no installed tool applies');
  });

  it('lists at most eight tools that did not run', () => {
    const tools = Array.from({ length: 11 }, (_, i) => tool({ id: `t${i}`, status: 'SKIPPED', reason: 'NOT_INSTALLED' }));
    expect(linterSummaryLine({ version: 1, status: 'PARTIAL', tools, skippedFiles: 0 }, 0)).toContain('and 3 more');
  });
});
