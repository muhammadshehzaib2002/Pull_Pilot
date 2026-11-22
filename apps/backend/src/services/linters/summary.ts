import type { LinterCoverage, LinterToolCoverage } from './types';

/** Plain-language reasons shared by the PR summary and the CLI report. */
export const LINTER_REASON_TEXT: Record<NonNullable<LinterToolCoverage['reason']>, string> = {
  DISABLED_BY_CONFIG: 'disabled in .aipr.yml',
  NOT_INSTALLED: 'not installed',
  HOSTED_ONLY: 'hosted review only',
  TIME_BUDGET: 'time budget used up',
  NO_SCANNABLE_FILES: 'no scannable files',
  TIMEOUT: 'timed out',
  OUTPUT_LIMIT: 'output limit exceeded',
  EXIT_CODE: 'crashed',
  UNPARSABLE_OUTPUT: 'unusable output',
  SPAWN_ERROR: 'could not start',
  RUNNER_UNAVAILABLE: 'runner unavailable',
  ABORTED: 'stopped',
};

/** One summary bullet, or null for reviews from before linters existed. */
export function linterSummaryLine(coverage: LinterCoverage | undefined, reportedFindings: number): string | null {
  if (!coverage || coverage.version !== 1) return null;
  const label = '- **Linters & SAST tools**:';
  if (coverage.status === 'DISABLED') {
    return `${label} off (${coverage.disabledBy === 'OPERATOR' ? 'disabled by the operator' : 'disabled in `.aipr.yml`'})`;
  }
  if (coverage.status === 'NOT_APPLICABLE' || coverage.tools.length === 0) return `${label} no installed tool applies to the changed file types`;
  const ran = coverage.tools.filter(tool => tool.status === 'RAN');
  const skipped = coverage.tools.filter(tool => tool.status === 'SKIPPED');
  const failed = coverage.tools.filter(tool => tool.status === 'FAILED');
  const security = ran.filter(tool => tool.kind === 'SECURITY').length;
  const notes = [...failed, ...skipped].slice(0, 8).map(tool => `${tool.id} (${tool.reason ? LINTER_REASON_TEXT[tool.reason] : 'not run'})`);
  const more = failed.length + skipped.length - notes.length;
  const truncated = coverage.tools.reduce((n, tool) => n + (tool.truncated ?? 0), 0);
  return `${label} ${ran.length} of ${coverage.tools.length} applicable tools ran (${security} security, ${ran.length - security} quality); ` +
    `${reportedFindings} finding(s) on changed lines${truncated ? ` (${truncated} more over the result cap)` : ''}; ` +
    `${skipped.length} skipped, ${failed.length} failed${notes.length ? `: ${notes.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : ''}.` +
    (skipped.length + failed.length ? ' A skipped or failed tool is not a clean result.' : '');
}
