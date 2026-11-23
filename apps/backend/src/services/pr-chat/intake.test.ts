import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockRepoFindMany, mockDeliveryFindFirst, mockQueueAdd } = vi.hoisted(() => ({
  mockRepoFindMany: vi.fn(), mockDeliveryFindFirst: vi.fn(), mockQueueAdd: vi.fn(),
}));
vi.mock('../../config/prisma', () => ({ default: {
  repository: { findMany: mockRepoFindMany },
  commentDelivery: { findFirst: mockDeliveryFindFirst },
} }));
vi.mock('../../config/pr-chat-queue', () => ({ prChatQueue: { add: mockQueueAdd } }));
vi.mock('../../config/redis', () => ({ redisConnection: {} }));
vi.mock('../../config/queue', () => ({ analysisQueue: { add: vi.fn(), getJob: vi.fn() } }));

import { handlePrChatWebhook, parseChatEvent, type IntakeDeps, type PrChatJobData } from './intake';
import { memoryChatStore } from './store';
import { mockReq, mockRes } from '../../test-utils/express-mocks';
import { WebhookController } from '../../controllers/webhook.controller';

const repo = { id: 'repo-1', userId: 'owner-1', fullName: 'acme/api', installationId: 'inst-row', installation: { userId: 'owner-1', githubInstallationId: 77n } };

function issueComment(overrides: Record<string, any> = {}, comment: Record<string, any> = {}) {
  return { action: 'created', installation: { id: 77 }, repository: { id: 555, full_name: 'acme/api' },
    issue: { number: 9, pull_request: { url: 'x' } }, sender: { type: 'User' },
    comment: { id: 1001, body: '@pullpilot what does this PR change?', user: { id: 42, login: 'alice', type: 'User' }, author_association: 'COLLABORATOR', ...comment },
    ...overrides };
}
function reviewComment(comment: Record<string, any> = {}) {
  return { action: 'created', installation: { id: 77 }, repository: { id: 555, full_name: 'acme/api' },
    pull_request: { number: 9 }, sender: { type: 'User' },
    comment: { id: 2002, in_reply_to_id: 3003, body: '@pullpilot why is this a problem?', user: { id: 42, login: 'alice', type: 'User' }, author_association: 'COLLABORATOR', ...comment } };
}

let store: ReturnType<typeof memoryChatStore>;
let enqueued: { data: PrChatJobData; jobId: string }[];
let deps: IntakeDeps;
async function deliver(event: string, payload: any, custom = deps) {
  const res = mockRes();
  await handlePrChatWebhook(event, payload, res as any, custom);
  return res as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.REVIEW_CHAT_ENABLED; delete process.env.REVIEW_CHAT_MAX_REPLIES_PER_PR; delete process.env.REVIEW_CHAT_MAX_REPLIES_PER_REPO;
  mockRepoFindMany.mockResolvedValue([repo]);
  mockDeliveryFindFirst.mockResolvedValue({ id: 'delivery-1' });
  store = memoryChatStore();
  enqueued = [];
  deps = { store, now: () => Date.UTC(2026, 10, 22, 12), enqueue: async (data, jobId) => { enqueued.push({ data, jobId }); } };
});
afterEach(() => { delete process.env.REVIEW_CHAT_ENABLED; });

describe('PR chat webhook intake', () => {
  it('queues an @pullpilot comment with identifiers only, never the comment text', async () => {
    const res = await deliver('issue_comment', issueComment());
    expect(res.status).toHaveBeenCalledWith(202);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0].data).toEqual({ version: 1, mode: 'ANSWER', repositoryId: 'repo-1', userId: 'owner-1', githubRepoId: '555',
      githubInstallationId: '77', fullName: 'acme/api', prNumber: 9, kind: 'ISSUE', commentId: '1001', authorId: '42', trigger: 'MENTION' });
    expect(JSON.stringify(enqueued[0])).not.toContain('what does this PR change');
    expect(enqueued[0].jobId).not.toContain(':');
  });

  it('is idempotent by comment ID: a redelivered webhook is not answered twice', async () => {
    await deliver('issue_comment', issueComment());
    const second = await deliver('issue_comment', issueComment());
    expect(second.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'DUPLICATE' }));
    expect(enqueued).toHaveLength(1);
  });

  it('releases the claim when queueing fails so a redelivery can retry', async () => {
    const failing = { ...deps, enqueue: vi.fn().mockRejectedValueOnce(new Error('redis down')).mockResolvedValue(undefined) };
    expect((await deliver('issue_comment', issueComment(), failing)).status).toHaveBeenCalledWith(500);
    expect((await deliver('issue_comment', issueComment(), failing)).status).toHaveBeenCalledWith(202);
    expect(failing.enqueue).toHaveBeenCalledTimes(2);
  });

  it('ignores edited and deleted comments', async () => {
    for (const action of ['edited', 'deleted']) {
      const res = await deliver('issue_comment', issueComment({ action }));
      expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: `action-${action}-ignored` });
    }
    expect(enqueued).toHaveLength(0);
  });

  it('ignores bots, GitHub Apps and Pull Pilot replies to prevent loops', async () => {
    const cases = [
      issueComment({}, { user: { id: 9, login: 'pull-pilot[bot]', type: 'Bot' } }),
      issueComment({ sender: { type: 'Bot' } }),
      issueComment({}, { performed_via_github_app: { id: 1 } }),
      issueComment({}, { body: '@pullpilot answer text\n<!-- pullpilot-chat:v1 -->' }),
    ];
    for (const payload of cases) {
      const res = await deliver('issue_comment', payload);
      expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'automated-comment' });
    }
    expect(mockRepoFindMany).not.toHaveBeenCalled();
    expect(enqueued).toHaveLength(0);
  });

  it('ignores comments on plain issues and comments that do not address the bot', async () => {
    expect((await deliver('issue_comment', issueComment({ issue: { number: 9 } }))).json)
      .toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'not-a-pull-request' });
    expect((await deliver('issue_comment', issueComment({}, { body: 'LGTM' }))).json)
      .toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'not-addressed-to-pullpilot' });
    // A plain reply in a Pull Pilot thread is left for the reply-learning feature.
    expect((await deliver('pull_request_review_comment', reviewComment({ body: 'Fixed in the next commit.' }))).json)
      .toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'not-addressed-to-pullpilot' });
    expect(enqueued).toHaveLength(0);
  });

  it('answers a question without a mention only in a thread under a delivered Pull Pilot comment', async () => {
    mockDeliveryFindFirst.mockResolvedValueOnce(null);
    expect((await deliver('pull_request_review_comment', reviewComment({ body: 'why is this a problem?' }))).json)
      .toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'not-addressed-to-pullpilot' });
    expect(mockDeliveryFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { repositoryId: 'repo-1', kind: 'INLINE', githubCommentId: '3003', state: 'DELIVERED' } }));
    const res = await deliver('pull_request_review_comment', reviewComment({ id: 2003, body: 'why is this a problem?' }));
    expect(res.status).toHaveBeenCalledWith(202);
    expect(enqueued[0].data).toMatchObject({ kind: 'REVIEW', commentId: '2003', inReplyToId: '3003', trigger: 'THREAD_QUESTION' });
  });

  it('skips repositories that are not connected, or connected ambiguously', async () => {
    mockRepoFindMany.mockResolvedValueOnce([]);
    expect((await deliver('issue_comment', issueComment())).json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'inactive-repository' });
    mockRepoFindMany.mockResolvedValueOnce([repo, { ...repo, id: 'repo-2' }]);
    expect((await deliver('issue_comment', issueComment({}, { id: 1002 }))).json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'ambiguous-repository-ownership' });
    mockRepoFindMany.mockResolvedValueOnce([{ ...repo, installation: { userId: 'someone-else' } }]);
    expect((await deliver('issue_comment', issueComment({}, { id: 1003 }))).json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'repository-ownership-mismatch' });
    expect(mockRepoFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { githubRepoId: 555n, isActive: true, installation: { githubInstallationId: 77n } } }));
    expect(enqueued).toHaveLength(0);
  });

  it('caps replies per pull request, sends one limit notice, then stays silent', async () => {
    process.env.REVIEW_CHAT_MAX_REPLIES_PER_PR = '2';
    const results = [];
    for (let id = 1; id <= 5; id++) results.push((await deliver('issue_comment', issueComment({}, { id }))).status.mock.calls[0][0]);
    expect(results).toEqual([202, 202, 202, 200, 200]);
    expect(enqueued.map(e => e.data.mode)).toEqual(['ANSWER', 'ANSWER', 'LIMIT_NOTICE']);
  });

  it('ignores strangers before counting, so they cannot use up the daily limits', async () => {
    process.env.REVIEW_CHAT_MAX_REPLIES_PER_PR = '2'; process.env.REVIEW_CHAT_MAX_REPLIES_PER_REPO = '3';
    // 50 comments from people outside the repository who did not open the PR.
    for (let id = 1; id <= 50; id++) {
      const association = id % 2 ? 'NONE' : 'CONTRIBUTOR';
      const res = await deliver('issue_comment', issueComment({ issue: { number: 9, pull_request: {}, user: { id: 7 } } },
        { id, user: { id: 100 + id, login: `stranger${id}`, type: 'User' }, author_association: association }));
      expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'requester-not-allowed' });
    }
    expect(enqueued).toHaveLength(0);
    expect([...store.keys.keys()].some(key => key.includes(':rate:'))).toBe(false);
    // The team and the PR author are still answered; the first over-limit request still gets the notice.
    const member = await deliver('issue_comment', issueComment({}, { id: 501, author_association: 'MEMBER' }));
    const author = await deliver('issue_comment', issueComment({ issue: { number: 9, pull_request: {}, user: { id: 7 } } },
      { id: 502, user: { id: 7, login: 'author', type: 'User' }, author_association: 'NONE' }));
    const third = await deliver('issue_comment', issueComment({}, { id: 503, author_association: 'OWNER' }));
    expect([member, author, third].map(res => res.status.mock.calls[0][0])).toEqual([202, 202, 202]);
    expect(enqueued.map(e => e.data.mode)).toEqual(['ANSWER', 'ANSWER', 'LIMIT_NOTICE']);
    // Review-comment replies use the pull request's author the same way.
    expect(parseChatEvent('pull_request_review_comment', reviewComment({ author_association: 'NONE' })))
      .toEqual({ skip: 'requester-not-allowed' });
    expect(parseChatEvent('pull_request_review_comment', { ...reviewComment({ author_association: 'NONE' }), pull_request: { number: 9, user: { id: 42 } } }))
      .toMatchObject({ kind: 'REVIEW', authorId: '42' });
  });

  it('caps replies per repository across pull requests', async () => {
    process.env.REVIEW_CHAT_MAX_REPLIES_PER_REPO = '2';
    for (let id = 1; id <= 3; id++) await deliver('issue_comment', issueComment({ issue: { number: id, pull_request: {} } }, { id }));
    expect(enqueued).toHaveLength(2);
  });

  it('honours REVIEW_CHAT_ENABLED=false and fails closed on an invalid value', async () => {
    process.env.REVIEW_CHAT_ENABLED = 'false';
    expect((await deliver('issue_comment', issueComment())).json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'chat-disabled' });
    process.env.REVIEW_CHAT_ENABLED = 'yes';
    expect((await deliver('issue_comment', issueComment())).status).toHaveBeenCalledWith(500);
    expect(enqueued).toHaveLength(0);
  });

  it('rejects malformed payloads before any lookup', () => {
    expect(parseChatEvent('issue_comment', issueComment({}, { id: 'abc' }))).toEqual({ skip: 'invalid-comment-payload' });
    expect(parseChatEvent('issue_comment', issueComment({ repository: { id: 555 } }))).toEqual({ skip: 'invalid-comment-payload' });
    expect(parseChatEvent('issue_comment', { action: '<script>' })).toEqual({ skip: 'action-unknown-ignored' });
  });
});

describe('webhook controller routing', () => {
  it('routes signed comment events to PR chat instead of the review pipeline', async () => {
    const req = mockReq({ headers: { 'x-github-event': 'issue_comment' }, body: issueComment({ action: 'edited' }) });
    const res = mockRes();
    await WebhookController.handleGitHubEvent(req as any, res as any);
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'action-edited-ignored' });
    expect(mockRepoFindMany).not.toHaveBeenCalled();
  });
});
