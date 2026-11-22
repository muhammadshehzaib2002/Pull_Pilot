import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../services/pr-feedback/stats.service', () => ({ prFeedbackStats: vi.fn() }));
vi.mock('../config/prisma', () => ({ default: {} }));
import { PrFeedbackController } from './pr-feedback.controller';
import { prFeedbackStats } from '../services/pr-feedback/stats.service';
import { LoopError } from '../services/feedback-loop/workflow.service';
import { mockReq, mockRes } from '../test-utils/express-mocks';

const req = () => Object.assign(mockReq({ params: { id: 'repo' } as any }), { auth: { userId: 'owner' } });
beforeEach(() => { vi.resetAllMocks(); });

describe('PR feedback HTTP boundary', () => {
  it('passes the authenticated owner and repository to the stats service', async () => {
    vi.mocked(prFeedbackStats).mockResolvedValueOnce({ groups: [] } as any);
    const res = mockRes(); await PrFeedbackController.stats(req(), res);
    expect(prFeedbackStats).toHaveBeenCalledWith('repo', 'owner');
    expect(res.json).toHaveBeenCalledWith({ groups: [] });
  });
  it('keeps intentional errors and hides infrastructure details', async () => {
    vi.mocked(prFeedbackStats).mockRejectedValueOnce(new LoopError(404, 'Repository unavailable'));
    let res = mockRes(); await PrFeedbackController.stats(req(), res);
    expect(res.status).toHaveBeenCalledWith(404);
    vi.mocked(prFeedbackStats).mockRejectedValueOnce(new Error('postgres password=secret'));
    res = mockRes(); await PrFeedbackController.stats(req(), res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret');
  });
});
