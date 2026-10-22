const REASONS: Record<string, string> = {
  IGNORE_RULE: 'Matches repository ignore rules',
  BINARY_DIFF: 'Binary change; no text diff to review',
  NO_TEXT_CHANGES: 'No text changes to review',
  GROUP_LIMIT: 'Review group limit exceeded; split this PR',
  PREVIOUS_GROUP_FAILED: 'Not run because an earlier group failed',
  GROUP_INTERRUPTED: 'Review interrupted before a saved answer was available',
};
type FileCoverage = { path: string; status: 'PENDING' | 'REVIEWED' | 'FAILED' | 'SKIPPED'; reason?: string; groupId?: string };
const LABELS = { PENDING: 'Not reviewed yet', REVIEWED: 'Reviewed', FAILED: 'Failed', SKIPPED: 'Skipped' };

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
  const count = (status: FileCoverage['status']) => files.filter(file => file.status === status).length;
  const complete = data.status === 'COMPLETE' && files.every(file => file.status === 'REVIEWED' || file.reason === 'IGNORE_RULE');
  const stopped = ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMEOUT', 'SKIPPED'].includes(jobStatus ?? '');
  const status = complete ? 'Complete within eligible text changes' : data.status === 'IN_PROGRESS' && !stopped ? 'In progress' : 'Incomplete';
  return <section aria-label="AI review coverage" style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>
    <strong>AI review coverage: {status}</strong>
    <p>{count('REVIEWED')} reviewed, {count('FAILED')} failed, {count('SKIPPED')} skipped, {count('PENDING')} not reviewed yet. {String(data.completedGroups)} of {String(data.totalGroups)} groups completed.</p>
    <p>Reviewed means the file was supplied in a group with a saved AI answer. It does not mean every bug was found.</p>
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
