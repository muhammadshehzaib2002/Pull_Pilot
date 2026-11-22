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

/** Missing legacy coverage is never inferred from findings or included files. */
export function ReviewCoverageCard({ report, jobStatus }: { report: unknown; jobStatus?: string }) {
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
