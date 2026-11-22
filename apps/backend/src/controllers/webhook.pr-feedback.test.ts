import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, schedule, scheduleComment, chat } = vi.hoisted(() => ({
  db: { repository: { findMany: vi.fn() }, analysisJob: { create: vi.fn() } } as any,
  schedule: vi.fn(), scheduleComment: vi.fn(),
  chat: vi.fn(async (_e: string, _p: unknown, res: any) => res.status(200).json({ status: 'CHAT' })),
}));
vi.mock('../config/prisma', () => ({ default: db }));
vi.mock('../config/queue', () => ({ analysisQueue: { add: vi.fn(), getJob: vi.fn() } }));
vi.mock('../services/pr-feedback/scheduler', () => ({ schedulePrFeedbackFromWebhook: schedule, schedulePrFeedbackForCommentEvent: scheduleComment }));
vi.mock('../services/pr-chat/intake', () => ({ handlePrChatWebhook: chat }));

import { WebhookController } from './webhook.controller';
import { mockReq, mockRes } from '../test-utils/express-mocks';

const repo = { id: 'repo', userId: 'u', installationId: 'i', isPrivate: false, installation: { githubInstallationId: 1n } };
const payload = (action: string) => ({ action, repository: { id: 42, full_name: 'acme/app', private: false }, installation: { id: 1 },
  pull_request: { number: 7, head: { sha: 'h' }, base: { sha: 'b' } }, sender: { type: 'User', login: 'alice' } });
const deliver = async (event: string, body: unknown) => {
  const res = mockRes();
  await WebhookController.handleGitHubEvent(Object.assign(mockReq({ body }), { headers: { 'x-github-event': event } }) as any, res);
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  db.repository.findMany.mockResolvedValue([repo]);
  schedule.mockResolvedValue(true);
});

describe('webhook PR feedback scheduling', () => {
  it('schedules a sync for a resolved review thread without starting a review', async () => {
    const res = await deliver('pull_request_review_thread', payload('resolved'));
    expect(schedule).toHaveBeenCalledWith('pull_request_review_thread', expect.objectContaining({ action: 'resolved' }), repo);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ status: 'FEEDBACK_SCHEDULED', reason: 'review-thread' });
    expect(db.analysisJob.create).not.toHaveBeenCalled();
  });

  it('schedules the final pass on merge while closed PRs still start no review', async () => {
    const res = await deliver('pull_request', payload('closed'));
    expect(schedule).toHaveBeenCalledWith('pull_request', expect.objectContaining({ action: 'closed' }), repo);
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'action-closed-ignored' });
  });

  it('schedules feedback for a review comment reply and still hands it to PR chat', async () => {
    scheduleComment.mockResolvedValue(true);
    const body = { ...payload('created'), comment: { in_reply_to_id: 1 } };
    const res = await deliver('pull_request_review_comment', body);
    expect(scheduleComment).toHaveBeenCalledWith('pull_request_review_comment', body);
    expect(chat).toHaveBeenCalledWith('pull_request_review_comment', body, res);
    expect(res.json).toHaveBeenCalledWith({ status: 'CHAT' });
  });

  it('leaves top-level PR comments to chat only', async () => {
    await deliver('issue_comment', { ...payload('created'), comment: {} });
    expect(scheduleComment).not.toHaveBeenCalled();
    expect(chat).toHaveBeenCalled();
  });

  it('never schedules for repositories that are not connected', async () => {
    db.repository.findMany.mockResolvedValue([]);
    const res = await deliver('pull_request_review_thread', payload('resolved'));
    expect(schedule).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'inactive-repository' });
  });
});
