import type { ReactNode } from 'react';

const REASONS: Record<string, string> = {
  IGNORE_RULE: 'Matches repository ignore rules',
  BINARY_DIFF: 'Binary change; no text diff to review',
  NO_TEXT_CHANGES: 'No text changes to review',
  GROUP_LIMIT: 'Review group limit exceeded; split this PR',
  PREVIOUS_GROUP_FAILED: 'Not run because an earlier group failed',
  GROUP_INTERRUPTED: 'Review interrupted before a saved answer was available',
  REVIEW_TIME_BUDGET: 'Not run because the review ran out of time',
  'ai-group-timeout': 'The AI did not answer for this group within its time limit',
  'ai-finding-verification-incomplete': 'A proposed finding needs more source evidence; no clean review was recorded',
};
type FileCoverage = { path: string; status: 'PENDING' | 'REVIEWED' | 'FAILED' | 'SKIPPED'; reason?: string; groupId?: string };
const LABELS = { PENDING: 'Not reviewed yet', REVIEWED: 'Reviewed', FAILED: 'Failed', SKIPPED: 'Skipped' };
const INVESTIGATION_REASONS: Record<string, string> = {
  TURN_LIMIT: 'Investigation turn limit reached', TOOL_LIMIT: 'Tool request limit reached',
  SOURCE_LIMIT: 'Source download limit reached', OUTPUT_LIMIT: 'Results truncated to fit the budget',
  TREE_PARTIAL: 'Repository inventory incomplete', TOOL_UNAVAILABLE: 'A file or tool was unavailable',
  SEARCH_PARTIAL: 'Some source could not be searched', INTERRUPTED: 'Investigation interrupted',
  TIME_LIMIT: 'Time limit reached; answered from what was read',
  PROMPT_LIMIT: 'Too large for file reading; reviewed in one pass',
};
type Investigation = { groupId: string; version: 1; status: 'COMPLETE' | 'PARTIAL'; requests: number; toolCalls: number; reasons: string[] };
type FindingVerification = { groupId: string; version: 1; status: 'COMPLETE' | 'PARTIAL'; candidates: number; confirmed: number; rejected: number; unverifiable: number };
type AdditionalReview = { groupId: string; version: 1; status: 'COMPLETE' | 'LIMITED'; requests: number; initialCandidates: number; addedCandidates: number; duplicateCandidates: number };

const LINTER_REASONS: Record<string, string> = {
  DISABLED_BY_CONFIG: 'Turned off in .aipr.yml', NOT_INSTALLED: 'Not installed on the review runner', HOSTED_ONLY: 'Runs in hosted reviews only',
  TIME_BUDGET: 'Not run: the linter time budget was used up', NO_SCANNABLE_FILES: 'No scannable files', TIMEOUT: 'Timed out',
  OUTPUT_LIMIT: 'Output exceeded the size limit', EXIT_CODE: 'The tool crashed', UNPARSABLE_OUTPUT: 'The tool printed unusable output',
  SPAWN_ERROR: 'The tool could not start', RUNNER_UNAVAILABLE: 'The linter runner was unavailable', ABORTED: 'Stopped with the review',
};
type LinterTool = { id: string; name: string; kind: 'SECURITY' | 'QUALITY'; status: 'RAN' | 'SKIPPED' | 'FAILED'; reason?: string; files: number; findings: number; unchangedLine?: number; truncated?: number };
const LINTER_LABELS = { RAN: 'Ran', SKIPPED: 'Skipped', FAILED: 'Failed' };

/** Which linters / SAST tools ran, were skipped or failed. A tool that did not run is never shown as clean. */
export function LinterCoverage({ report }: { report: unknown }) {
  if (!report || typeof report !== 'object') return null;
  const data = report as Record<string, unknown>;
  if (data.version !== 1 || !['COMPLETE', 'PARTIAL', 'DISABLED', 'NOT_APPLICABLE'].includes(String(data.status))
    || !Array.isArray(data.tools) || data.tools.length > 100
    || !data.tools.every(tool => tool && typeof tool === 'object' && typeof tool.id === 'string' && typeof tool.name === 'string'
      && Object.hasOwn(LINTER_LABELS, String(tool.status)) && ['SECURITY', 'QUALITY'].includes(tool.kind)
      && Number.isSafeInteger(tool.files) && Number.isSafeInteger(tool.findings) && tool.findings >= 0
      && (tool.reason === undefined || typeof tool.reason === 'string'))) return null;
  const tools = data.tools as LinterTool[];
  const section = (body: ReactNode) => <section aria-label="Linter coverage" style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>{body}</section>;
  if (data.status === 'DISABLED') return section(<strong>Linters and SAST tools: Off ({data.disabledBy === 'OPERATOR' ? 'disabled by the operator' : 'disabled in .aipr.yml'})</strong>);
  if (!tools.length) return section(<strong>Linters and SAST tools: no tool applies to the changed file types</strong>);
  const count = (status: LinterTool['status']) => tools.filter(tool => tool.status === status).length;
  const notRun = count('SKIPPED') + count('FAILED');
  return section(<>
    <strong>Linters and SAST tools: {notRun ? 'Incomplete' : 'All applicable tools ran'}</strong>
    <p>{count('RAN')} ran, {count('SKIPPED')} skipped, {count('FAILED')} failed. Only results on changed lines are reported.{notRun ? ' A skipped or failed tool is not a clean result.' : ''}</p>
    <details>
      <summary>Tool details ({tools.length})</summary>
      <ul style={{ maxHeight: 280, overflowY: 'auto', overflowWrap: 'anywhere' }}>
        {tools.map(tool => <li key={tool.id}>
          <code>{tool.name}</code> ({tool.kind === 'SECURITY' ? 'security' : 'quality'}) — {LINTER_LABELS[tool.status]}
          {tool.status === 'RAN' ? `: ${tool.findings} finding${tool.findings === 1 ? '' : 's'} on changed lines in ${tool.files} file${tool.files === 1 ? '' : 's'}${tool.truncated ? `, ${tool.truncated} more over the result cap` : ''}`
            : `: ${LINTER_REASONS[tool.reason ?? ''] ?? 'Did not run'}`}
        </li>)}
      </ul>
    </details>
  </>);
}

/** AI review coverage, followed by linter coverage when the review recorded it. */
export function ReviewCoverageCard({ report, jobStatus, linters }: { report: unknown; jobStatus?: string; linters?: unknown }) {
  return <><AiReviewCoverage report={report} jobStatus={jobStatus} /><LinterCoverage report={linters} /></>;
}

/** Missing legacy coverage is never inferred from findings or included files. */
function AiReviewCoverage({ report, jobStatus }: { report: unknown; jobStatus?: string }) {
  if (!report || typeof report !== 'object') return null;
  const data = report as Record<string, unknown>;
  if (data.version !== 1 || !['IN_PROGRESS', 'COMPLETE', 'PARTIAL'].includes(String(data.status))
    || !Number.isSafeInteger(data.totalGroups) || Number(data.totalGroups) < 0
    || !Number.isSafeInteger(data.completedGroups) || Number(data.completedGroups) < 0
    || Number(data.completedGroups) > Number(data.totalGroups)
    || !Array.isArray(data.files) || data.files.length > 100
    || !data.files.every(file => file && typeof file === 'object' && typeof file.path === 'string'
      && Object.hasOwn(LABELS, String(file.status)) && (file.reason === undefined || typeof file.reason === 'string'))) return null;
  const files = data.files as FileCoverage[];
  if (data.investigations !== undefined && (!Array.isArray(data.investigations) || data.investigations.length > 100
    || !data.investigations.every(item => item && item.version === 1 && typeof item.groupId === 'string'
      && ['COMPLETE', 'PARTIAL'].includes(item.status) && Number.isSafeInteger(item.requests) && item.requests >= 0 && item.requests <= 5
      && Number.isSafeInteger(item.toolCalls) && item.toolCalls >= 0 && item.toolCalls <= 12
      && Array.isArray(item.reasons) && item.reasons.length <= 9 && item.reasons.every((reason: unknown) => typeof reason === 'string' && Object.hasOwn(INVESTIGATION_REASONS, reason))))) return null;
  const investigations = (data.investigations ?? []) as Investigation[];
  if (data.findingVerifications !== undefined && (!Array.isArray(data.findingVerifications) || data.findingVerifications.length > 100
    || !data.findingVerifications.every(item => item && item.version === 1 && typeof item.groupId === 'string'
      && ['COMPLETE', 'PARTIAL'].includes(item.status)
      && ['candidates', 'confirmed', 'rejected', 'unverifiable'].every(key => Number.isSafeInteger(item[key]) && item[key] >= 0 && item[key] <= 10)
      && item.confirmed + item.rejected + item.unverifiable === item.candidates))) return null;
  const verifications = (data.findingVerifications ?? []) as FindingVerification[];
  const partialVerification = verifications.some(item => item.status === 'PARTIAL' || item.unverifiable > 0);
  if (data.additionalReviews !== undefined && (!Array.isArray(data.additionalReviews) || data.additionalReviews.length > 100
    || !data.additionalReviews.every(item => item && item.version === 1 && typeof item.groupId === 'string'
      && ['COMPLETE', 'LIMITED'].includes(item.status) && [0, 1].includes(item.requests)
      && ['initialCandidates', 'addedCandidates', 'duplicateCandidates'].every(key => Number.isSafeInteger(item[key]) && item[key] >= 0 && item[key] <= 10)
      && item.initialCandidates + item.addedCandidates <= 10))) return null;
  const additional = (data.additionalReviews ?? []) as AdditionalReview[];
  const additionalLimited = additional.some(item => item.status === 'LIMITED');
  const partialInvestigation = investigations.some(item => item.status === 'PARTIAL' || item.reasons.length > 0);
  const count = (status: FileCoverage['status']) => files.filter(file => file.status === status).length;
  const complete = data.status === 'COMPLETE' && !partialInvestigation && !partialVerification && !additionalLimited && files.every(file => file.status === 'REVIEWED' || file.reason === 'IGNORE_RULE');
  const stopped = ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMEOUT', 'SKIPPED'].includes(jobStatus ?? '');
  const status = complete ? 'Complete within eligible text changes' : data.status === 'IN_PROGRESS' && !stopped ? 'In progress' : 'Incomplete';
  return <section aria-label="AI review coverage" style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>
    <strong>AI review coverage: {status}</strong>
    <p>{count('REVIEWED')} reviewed, {count('FAILED')} failed, {count('SKIPPED')} skipped, {count('PENDING')} not reviewed yet. {String(data.completedGroups)} of {String(data.totalGroups)} groups completed.</p>
    <p>Reviewed means the file was supplied in a group with a saved AI answer. It does not mean every bug was found.</p>
    {additional.length > 0 && <div aria-label="Additional defect search">
      <strong>Additional defect search: {additionalLimited ? 'Limit reached' : 'Completed within limits'}</strong>
      <p>{additional.reduce((sum, item) => sum + item.addedCandidates, 0)} extra candidates before verification, from {additional.reduce((sum, item) => sum + item.requests, 0)} additional model requests. This is not proof that every bug was found.</p>
      {additionalLimited && <p>The finding cap prevented an additional search for some groups.</p>}
    </div>}
    {verifications.length > 0 && <div aria-label="Finding verification">
      <strong>Finding check: {partialVerification ? 'Incomplete' : 'Completed'}</strong>
      <p>{verifications.reduce((sum, item) => sum + item.confirmed, 0)} confirmed, {verifications.reduce((sum, item) => sum + item.rejected, 0)} rejected, {verifications.reduce((sum, item) => sum + item.unverifiable, 0)} unverifiable by a second model pass. This is not independent verification.</p>
      {partialVerification && <p>Some proposed findings need more source evidence. This review must not be treated as a clean result.</p>}
    </div>}
    {investigations.length > 0 && <div aria-label="Code investigation">
      <strong>Code investigation: {partialInvestigation ? 'Partial' : 'Completed within limits'}</strong>
      <p>{investigations.reduce((sum, item) => sum + item.requests, 0)} model requests, {investigations.reduce((sum, item) => sum + item.toolCalls, 0)} tool requests. Additional source was background for the changed files; it is not counted as reviewed.</p>
      {partialInvestigation && <ul>{[...new Set(investigations.flatMap(item => item.reasons))].map(reason => <li key={reason}>{INVESTIGATION_REASONS[reason]}</li>)}</ul>}
    </div>}
    <details>
      <summary>File details ({files.length})</summary>
      <ul style={{ maxHeight: 280, overflowY: 'auto', overflowWrap: 'anywhere' }}>
        {files.map((file, i) => <li key={`${file.path}:${i}`}>
          <code>{file.path}</code> — {LABELS[file.status]}
          {file.reason && `: ${REASONS[file.reason] ?? 'The AI review did not complete for this file'}`}
        </li>)}
      </ul>
    </details>
  </section>;
}
