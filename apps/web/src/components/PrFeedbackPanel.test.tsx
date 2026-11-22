import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
const { mockApi } = vi.hoisted(() => ({ mockApi: vi.fn() }));
vi.mock('../lib/api', () => ({ api: mockApi }));
import { PrFeedbackPanel, type PrFeedbackGroup, type PrFeedbackStats } from './PrFeedbackPanel';

const group = (over: Partial<PrFeedbackGroup> = {}): PrFeedbackGroup => ({ key: 'category:LLM:STYLE', label: 'STYLE', kind: 'CATEGORY',
  findings: 8, thumbsUp: 1, thumbsDown: 6, resolved: 2, accepted: 1, rejected: 6, willFixLater: 0, decided: 7,
  addressed: 1, notAddressed: 9, outdated: 0, unknown: 1, rejectRate: 0.857, addressedRate: 0.1,
  security: false, noisy: false, reasons: [], suggestion: null, ...over });
const stats = (over: Partial<PrFeedbackStats> = {}): PrFeedbackStats => ({ enabled: true, partial: false,
  policy: { version: 'pr_feedback_v1', minDecided: 5, rejectRate: 0.6, minAddressedKnown: 10, lowAddressedRate: 0.1, windowDays: 90 },
  summary: { comments: 0, thumbsUp: 0, thumbsDown: 0 }, groups: [], ...over });

beforeEach(() => { vi.resetAllMocks(); });

describe('PR feedback panel', () => {
  it('shows per-rule counts, the addressed rate and a noisy-rule suggestion without acting on it', async () => {
    mockApi.mockResolvedValueOnce(stats({ summary: { comments: 2, thumbsUp: 3, thumbsDown: 1 }, groups: [
      group({ key: 'rule:r1', label: 'Rule: No TODO comments', kind: 'RULE', noisy: true, reasons: ['HIGH_REJECT_RATE', 'LOW_ADDRESSED_RATE'],
        suggestion: 'Consider turning off or narrowing the repository rule "No TODO comments" on the Rules page. Nothing changes until you do.' }),
      group({ key: 'category:LLM:SECURITY', label: 'SECURITY', security: true, decided: 0, rejectRate: null, addressedRate: null }),
    ] }));
    render(<PrFeedbackPanel repositoryId="repo" />);
    expect(mockApi).toHaveBeenCalledWith('/api/repositories/repo/pr-feedback');
    const row = (await screen.findByText('Rule: No TODO comments')).closest('tr')!;
    expect(row).toHaveAttribute('data-noisy', 'true');
    expect(row).toHaveTextContent('Noisy: often rejected, rarely changed after review');
    expect(row).toHaveTextContent('6/7 (86%)');
    expect(row).toHaveTextContent('10%');
    expect(screen.getByText(/Consider turning off or narrowing/)).toBeTruthy();
    expect(screen.getByText(/Summary comments: 👍 3 · 👎 1 across 2 summaries/)).toBeTruthy();
    expect(screen.getByText(/nothing is turned off automatically/)).toBeTruthy();
    expect(screen.getByText('SECURITY').closest('tr')).toHaveTextContent('—');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(mockApi).toHaveBeenCalledTimes(1);
  });
  it('explains an empty state, a disabled deployment and partial data', async () => {
    mockApi.mockResolvedValueOnce(stats({ enabled: false, partial: true }));
    render(<PrFeedbackPanel repositoryId="repo" />);
    expect(await screen.findByText(/No PR feedback yet/)).toBeTruthy();
    expect(screen.getByText(/REVIEW_PR_FEEDBACK_ENABLED=false/)).toBeTruthy();
    expect(screen.getByText(/most recent signals only/)).toBeTruthy();
  });
  it('reports an unavailable endpoint', async () => {
    mockApi.mockRejectedValueOnce({ status: 503 });
    render(<PrFeedbackPanel repositoryId="repo" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('PR feedback unavailable.');
  });
});
