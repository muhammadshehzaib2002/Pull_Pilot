'use client';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export interface PrFeedbackGroup {
  key: string; label: string; kind: 'RULE' | 'PROBE' | 'CATEGORY' | 'PLEASE_CHECK';
  findings: number; thumbsUp: number; thumbsDown: number; resolved: number;
  accepted: number; rejected: number; willFixLater: number; decided: number;
  addressed: number; notAddressed: number; outdated: number; unknown: number;
  rejectRate: number | null; addressedRate: number | null;
  security: boolean; noisy: boolean; reasons: string[]; suggestion: string | null;
}
export interface PrFeedbackStats {
  enabled: boolean; partial: boolean;
  policy: { version: string; minDecided: number; rejectRate: number; minAddressedKnown: number; lowAddressedRate: number; windowDays: number };
  summary: { comments: number; thumbsUp: number; thumbsDown: number };
  groups: PrFeedbackGroup[];
}

const percent = (value: number | null) => value === null ? '—' : `${Math.round(value * 100)}%`;
const REASON_LABELS: Record<string, string> = { HIGH_REJECT_RATE: 'often rejected', LOW_ADDRESSED_RATE: 'rarely changed after review' };

/** Reactions, replies, resolved threads and later commits on Pull Pilot's PR comments, per rule or category. */
export function PrFeedbackPanel({ repositoryId }: { repositoryId: string }) {
  const [stats, setStats] = useState<PrFeedbackStats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<PrFeedbackStats>(`/api/repositories/${repositoryId}/pr-feedback`)
      .then(value => { if (active) { setStats(value); setError(''); } })
      .catch(() => { if (active) setError('PR feedback unavailable.'); });
    return () => { active = false; };
  }, [repositoryId]);

  return <section className="glass-card" aria-label="Feedback from pull requests">
    <h3>Feedback from pull requests</h3>
    <p>Reactions, replies and resolved threads on Pull Pilot&apos;s comments from people with write access, plus whether the flagged lines changed in a later commit (&quot;addressed&quot; means changed, not verified fixed). Last {stats?.policy.windowDays ?? 90} days.</p>
    {error && <p role="alert">{error}</p>}
    {stats && !stats.enabled && <p>Collection is turned off for this deployment (REVIEW_PR_FEEDBACK_ENABLED=false). Existing data is shown.</p>}
    {stats?.partial && <p>Showing the most recent signals only; older ones were left out of these counts.</p>}
    {stats && (stats.summary.comments > 0) && <p>Summary comments: 👍 {stats.summary.thumbsUp} · 👎 {stats.summary.thumbsDown} across {stats.summary.comments} summaries.</p>}
    {stats && (stats.groups.length === 0 ? <p>No PR feedback yet. It appears after people react to, reply to or resolve Pull Pilot&apos;s comments, or push a later commit.</p> :
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
          <thead><tr>
            <th scope="col" style={{ textAlign: 'left' }}>Rule or category</th>
            <th scope="col">Findings</th><th scope="col" title="Thumbs up">👍</th><th scope="col" title="Thumbs down">👎</th>
            <th scope="col">Resolved</th><th scope="col">Rejected</th><th scope="col">Addressed rate</th>
          </tr></thead>
          <tbody>
            {stats.groups.map(group => <tr key={group.key} data-noisy={group.noisy ? 'true' : undefined}>
              <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>
                {group.label}
                {group.noisy && <span style={{ marginLeft: 6, color: 'var(--warning, #d97706)' }}> Noisy: {group.reasons.map(r => REASON_LABELS[r] ?? r).join(', ')}</span>}
              </th>
              <td>{group.findings}</td><td>{group.thumbsUp}</td><td>{group.thumbsDown}</td><td>{group.resolved}</td>
              <td>{group.decided ? `${group.rejected}/${group.decided} (${percent(group.rejectRate)})` : '—'}</td>
              <td title={`${group.addressed} changed, ${group.notAddressed} unchanged, ${group.outdated} outdated, ${group.unknown} unknown`}>{percent(group.addressedRate)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>)}
    {stats?.groups.filter(g => g.noisy && g.suggestion).map(g => <p key={`s:${g.key}`}><strong>{g.label}:</strong> {g.suggestion}</p>)}
    {stats && <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>Suggestions only: nothing is turned off automatically. Security findings are never hidden or downgraded because of this feedback.</p>}
  </section>;
}
