import { describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ReviewCoverageCard } from './ReviewCoverageCard';
const report = { version: 1, status: 'PARTIAL', totalGroups: 3, completedGroups: 1, files: [
  { path: 'payment.ts', status: 'REVIEWED', groupId: 'a' },
  { path: 'order.ts', status: 'FAILED', groupId: 'b', reason: 'ai-rate-limited' },
  { path: 'product.ts', status: 'PENDING', groupId: 'c', reason: 'PREVIOUS_GROUP_FAILED' },
  { path: 'lock.json', status: 'SKIPPED', reason: 'IGNORE_RULE' },
] };
describe('AI review file coverage', () => {
  it('discloses a missed-defect search and its finding cap without claiming exhaustive coverage', () => {
    render(<ReviewCoverageCard report={{ version: 1, status: 'COMPLETE', totalGroups: 1, completedGroups: 1,
      files: [report.files[0]], additionalReviews: [{ version: 1, groupId: 'a', status: 'LIMITED', requests: 0, initialCandidates: 10, addedCandidates: 0, duplicateCandidates: 0 }] }} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
    expect(screen.getByText('Additional defect search: Limit reached')).toBeTruthy();
    expect(screen.getByText(/not proof that every bug was found/)).toBeTruthy();
  });
  it('shows the second-pass counts without treating uncertain findings as a clean result', () => {
    render(<ReviewCoverageCard report={{ version: 1, status: 'COMPLETE', totalGroups: 1, completedGroups: 1,
      files: [report.files[0]], findingVerifications: [{ version: 1, groupId: 'a', status: 'PARTIAL', candidates: 3, confirmed: 1, rejected: 1, unverifiable: 1 }] }} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
    expect(screen.getByText('Finding check: Incomplete')).toBeTruthy();
    expect(screen.getByText(/1 confirmed, 1 rejected, 1 unverifiable/)).toBeTruthy();
    expect(screen.getByText(/must not be treated as a clean result/)).toBeTruthy();
  });
  it('rejects invalid verification totals', () => {
    expect(render(<ReviewCoverageCard report={{ ...report, findingVerifications: [{ version: 1, groupId: 'a', status: 'COMPLETE', candidates: 1, confirmed: 2, rejected: 0, unverifiable: 0 }] }} />).container.textContent).toBe('');
  });
  it('discloses partial investigation without counting background source as reviewed', () => {
    render(<ReviewCoverageCard report={{ version: 1, status: 'COMPLETE', totalGroups: 1, completedGroups: 1,
      files: [report.files[0]], investigations: [{ version: 1, groupId: 'a', status: 'PARTIAL', requests: 3, toolCalls: 2, reasons: ['SOURCE_LIMIT'] }] }} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
    expect(screen.getByText('Code investigation: Partial')).toBeTruthy();
    expect(screen.getByText('Source download limit reached')).toBeTruthy();
    expect(screen.getByText(/Additional source was background/)).toBeTruthy();
    expect(screen.getByText(/1 reviewed, 0 failed/)).toBeTruthy();
  });
  it('explains group time-limit failures and files skipped for the review deadline', () => {
    render(<ReviewCoverageCard report={{ ...report, files: [report.files[0],
      { path: 'order.ts', status: 'FAILED', groupId: 'b', reason: 'ai-group-timeout' },
      { path: 'product.ts', status: 'SKIPPED', groupId: 'c', reason: 'REVIEW_TIME_BUDGET' }] }} jobStatus="COMPLETED" />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
    expect(screen.getByText(/did not answer for this group within its time limit/)).toBeTruthy();
    expect(screen.getByText(/Not run because the review ran out of time/)).toBeTruthy();
  });
  it('distinguishes failed, skipped and unattempted files from reviewed files', () => {
    render(<ReviewCoverageCard report={report} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
    expect(screen.getByText(/1 reviewed, 1 failed, 1 skipped, 1 not reviewed yet/)).toBeTruthy();
    expect(screen.getByText(/Not run because an earlier group failed/)).toBeTruthy();
    expect(screen.getByText(/does not mean every bug was found/)).toBeTruthy();
  });
  it('shows a successful empty-answer file as reviewed', () => {
    render(<ReviewCoverageCard report={{ ...report, status: 'COMPLETE', totalGroups: 1,
      files: [report.files[0], report.files[3]] }} />);
    expect(screen.getByText('AI review coverage: Complete within eligible text changes')).toBeTruthy();
    expect(screen.getByText(/1 reviewed, 0 failed, 1 skipped, 0 not reviewed yet/)).toBeTruthy();
  });
  it('does not turn inconsistent complete metadata into a complete claim', () => {
    render(<ReviewCoverageCard report={{ ...report, status: 'COMPLETE' }} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
  });
  it.each(['CANCELLED', 'TIMEOUT', 'FAILED'])('does not show a stopped %s job as still in progress', jobStatus => {
    render(<ReviewCoverageCard report={{ ...report, status: 'IN_PROGRESS' }} jobStatus={jobStatus} />);
    expect(screen.getByText('AI review coverage: Incomplete')).toBeTruthy();
  });
  it('lists which linters ran, were skipped or failed, without treating a skipped tool as clean', () => {
    render(<ReviewCoverageCard report={undefined} linters={{ version: 1, status: 'PARTIAL', skippedFiles: 0, tools: [
      { id: 'ruff', name: 'Ruff', kind: 'QUALITY', status: 'RAN', files: 2, findings: 3, truncated: 1 },
      { id: 'bandit', name: 'Bandit', kind: 'SECURITY', status: 'SKIPPED', reason: 'NOT_INSTALLED', files: 2, findings: 0 },
      { id: 'pylint', name: 'Pylint', kind: 'QUALITY', status: 'FAILED', reason: 'TIMEOUT', files: 2, findings: 0 },
    ] }} />);
    expect(screen.getByText('Linters and SAST tools: Incomplete')).toBeTruthy();
    expect(screen.getByText(/1 ran, 1 skipped, 1 failed/)).toBeTruthy();
    expect(screen.getByText(/A skipped or failed tool is not a clean result/)).toBeTruthy();
    expect(screen.getByText(/3 findings on changed lines in 2 files, 1 more over the result cap/)).toBeTruthy();
    expect(screen.getByText(/Not installed on the review runner/)).toBeTruthy();
    expect(screen.getByText(/Timed out/)).toBeTruthy();
  });
  it('shows linters switched off and all-ran states next to the AI coverage', () => {
    render(<ReviewCoverageCard report={{ ...report, status: 'COMPLETE', totalGroups: 1, files: [report.files[0]] }}
      linters={{ version: 1, status: 'COMPLETE', skippedFiles: 0, tools: [{ id: 'ruff', name: 'Ruff', kind: 'QUALITY', status: 'RAN', files: 1, findings: 0 }] }} />);
    expect(screen.getByText('AI review coverage: Complete within eligible text changes')).toBeTruthy();
    expect(screen.getByText('Linters and SAST tools: All applicable tools ran')).toBeTruthy();
    cleanup();
    render(<ReviewCoverageCard report={undefined} linters={{ version: 1, status: 'DISABLED', disabledBy: 'REPOSITORY', skippedFiles: 0, tools: [] }} />);
    expect(screen.getByText('Linters and SAST tools: Off (disabled in .aipr.yml)')).toBeTruthy();
  });
  it.each([{ version: 2, status: 'COMPLETE', tools: [] }, { version: 1, status: 'COMPLETE', tools: [{ id: 'x', name: 'X', kind: 'QUALITY', status: 'CLEAN', files: 1, findings: 0 }] },
    { version: 1, status: 'COMPLETE', tools: null }])('ignores invalid linter metadata', value => {
    expect(render(<ReviewCoverageCard report={undefined} linters={value} />).container.textContent).toBe('');
  });
  it.each([undefined, {}, { ...report, version: 2 }, { ...report, files: null },
    { ...report, totalGroups: -1 }, { ...report, completedGroups: 4 },
    { ...report, files: [{ path: 'x', status: 'constructor' }] }])('tolerates old or invalid metadata', value => {
    expect(render(<ReviewCoverageCard report={value} />).container.textContent).toBe('');
  });
});
