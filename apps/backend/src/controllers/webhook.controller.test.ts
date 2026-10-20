import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../services/review-checkpoint.service', () => ({ purgeRepositoryReviewCheckpointPayloads: vi.fn(async () => {}) }));
vi.mock('../workers/review-recovery', () => ({ cancelDisconnectedReviews: vi.fn(async () => {}) }));
vi.mock('../services/comment-delivery.service', () => ({ purgeRepositoryDeliveryPayloads: vi.fn(async () => {}) }));

const {
  mockRepoFindFirst,
  mockRepoFindUnique,
  mockRepoFindMany,
  mockRepoCreate,
  mockRepoUpdate,
  mockRepoUpdateMany,
  mockRepoUpsert,
  mockJobCreate,
  mockJobFindFirst,
  mockJobUpdate,
  mockJobUpdateMany,
  mockFindPull,
  mockIssueComment,
  transactionState,
  mockQueueAdd,
  mockQueueGetJob,
  noticeClaims,
  mockNoticeCreate,
  mockNoticeDelete,
  mockInstallationUpsert,
  mockInstallationDeleteMany,
  mockInstallationFindUnique,
  mockCachedFileDeleteMany,
} = vi.hoisted(() => ({
  mockRepoFindFirst: vi.fn(),
  mockRepoFindUnique: vi.fn(),
  mockRepoFindMany: vi.fn(async (args: any) => {
    if (!args?.where?.githubRepoId) return [];
    const result = await mockRepoFindFirst(args);
    return result ? [result] : [];
  }),
  mockRepoCreate: vi.fn(),
  mockRepoUpdate: vi.fn(),
  mockRepoUpdateMany: vi.fn(),
  mockRepoUpsert: vi.fn(),
  mockJobCreate: vi.fn(),
  mockJobFindFirst: vi.fn(),
  mockJobUpdate: vi.fn(),
  mockJobUpdateMany: vi.fn(),
  mockFindPull: vi.fn(),
  mockIssueComment: vi.fn(),
  transactionState: { tail: Promise.resolve() },
  mockQueueAdd: vi.fn(),
  mockQueueGetJob: vi.fn(),
  noticeClaims: new Set<string>(),
  mockNoticeCreate: vi.fn(),
  mockNoticeDelete: vi.fn(),
  mockInstallationUpsert: vi.fn(),
  mockInstallationDeleteMany: vi.fn(),
  mockInstallationFindUnique: vi.fn(),
  mockCachedFileDeleteMany: vi.fn(),
}));

vi.mock('../config/prisma', () => ({
  default: {
    repository: {
      findFirst: mockRepoFindFirst,
      findUnique: mockRepoFindUnique,
      findMany: mockRepoFindMany,
      create: mockRepoCreate,
      update: mockRepoUpdate,
      updateMany: mockRepoUpdateMany,
      upsert: mockRepoUpsert,
    },
    installation: {
      upsert: mockInstallationUpsert,
      deleteMany: mockInstallationDeleteMany,
      findUnique: mockInstallationFindUnique,
    },
    analysisJob: { create: mockJobCreate, findFirst: mockJobFindFirst, update: mockJobUpdate, updateMany: mockJobUpdateMany },
    $transaction: (run: any) => {
      // Model PostgreSQL serialization for concurrent controller deliveries.
      const result = transactionState.tail.then(() => run({
        $queryRaw: vi.fn(async () => []),
        analysisJob: { create: mockJobCreate, findFirst: mockJobFindFirst, update: mockJobUpdate },
      }));
      transactionState.tail = result.then(() => undefined, () => undefined);
      return result;
    },
    usageLedger: { upsert: vi.fn() },
    quotaNotice: { create: mockNoticeCreate, delete: mockNoticeDelete },
    cachedFile: { deleteMany: mockCachedFileDeleteMany },
    cachedImport: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  },
}));

vi.mock('../config/queue', () => ({
  analysisQueue: { add: mockQueueAdd, getJob: mockQueueGetJob },
}));

vi.mock('../services/github-app.service', () => ({ GitHubAppService: {
  getInstallationService: vi.fn(async () => ({
    findOpenPullRequestForHead: mockFindPull, createIssueComment: mockIssueComment,
  })),
} }));

vi.mock('../services/quota.service', () => ({
  QuotaService: {
    checkQuota: vi.fn().mockResolvedValue({ allowed: true, usage: { current: 0, limit: 50 } }),
    reserveReview: vi.fn().mockResolvedValue({ allowed: true, usage: { current: 1, limit: 50 } }),
    getQuotaExceededComment: vi.fn(() => 'quota exceeded'),
    getCurrentBillingMonth: vi.fn(() => '2026-10'),
  },
}));

import { WebhookController } from './webhook.controller';
import { mockReq, mockRes } from '../test-utils/express-mocks';
import { cancelDisconnectedReviews } from '../workers/review-recovery';
import { QuotaService } from '../services/quota.service';

beforeEach(() => {
  vi.clearAllMocks();
  mockJobFindFirst.mockReset().mockResolvedValue(null);
  mockFindPull.mockReset().mockResolvedValue(null);
  mockQueueGetJob.mockReset().mockResolvedValue(undefined);
  mockQueueAdd.mockReset().mockResolvedValue({ id: 'queued' });
  mockJobUpdateMany.mockReset().mockResolvedValue({ count: 1 });
  mockJobUpdate.mockReset().mockImplementation(async ({ data }: any) => ({ id: 'job-1', ...data }));
  noticeClaims.clear();
  mockNoticeCreate.mockReset().mockImplementation(async ({ data }: any) => {
    const key = `${data.githubRepoId}/${data.pullNumber}/${data.billingMonth}`;
    if (noticeClaims.has(key)) throw Object.assign(new Error('Duplicate notice'), { code: 'P2002' });
    noticeClaims.add(key); return data;
  });
  mockNoticeDelete.mockReset().mockResolvedValue({});
  mockIssueComment.mockReset().mockResolvedValue({ ok: true });
  vi.mocked(QuotaService.reserveReview).mockReset().mockResolvedValue({ allowed: true, usage: { current: 1, limit: 50 } } as any);
  vi.mocked(QuotaService.getCurrentBillingMonth).mockReturnValue('2026-10');
  vi.mocked(QuotaService.checkQuota).mockResolvedValue({ allowed: true, usage: { current: 0, limit: 50 } } as any);
});

describe('WebhookController.handleGitHubEvent — ping', () => {
  it('responds 200 pong to a ping event', async () => {
    const req = mockReq({ headers: { 'x-github-event': 'ping' }, body: {} });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ message: 'pong' });
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });
});

describe('WebhookController.handleGitHubEvent — installation', () => {
  it('registers new installation on action "created"', async () => {
    const req = mockReq({
      headers: { 'x-github-event': 'installation' },
      body: {
        action: 'created',
        installation: {
          id: 55555,
          account: { login: 'my-org', type: 'Organization', avatar_url: 'https://avatar.png' },
        },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ status: 'PROCESSED', action: 'created' });
    expect(mockInstallationUpsert).toHaveBeenCalledWith({
      where: { githubInstallationId: BigInt(55555) },
      update: { accountLogin: 'my-org', accountType: 'Organization', avatarUrl: 'https://avatar.png' },
      create: {
        githubInstallationId: BigInt(55555),
        accountLogin: 'my-org',
        accountType: 'Organization',
        avatarUrl: 'https://avatar.png',
        createdByGithubId: null,
        plan: 'FREE',
      },
    });
  });

  it('deletes installation on action "deleted"', async () => {
    const req = mockReq({
      headers: { 'x-github-event': 'installation' },
      body: {
        action: 'deleted',
        installation: { id: 55555, account: { login: 'my-org' } },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockInstallationDeleteMany).toHaveBeenCalledWith({
      where: { githubInstallationId: BigInt(55555) },
    });
  });

  it('clears cached code for the installation repositories before deleting it', async () => {
    // The installation -> repository relation is onDelete: SetNull, so deleting
    // the installation leaves repositories (and their copied code) behind.
    // The cache must be cleared first, while the link still exists.
    mockRepoFindMany.mockResolvedValueOnce([{ id: 'r1' }, { id: 'r2' }]);

    const req = mockReq({
      headers: { 'x-github-event': 'installation' },
      body: { action: 'deleted', installation: { id: 55555, account: { login: 'my-org' } } },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockRepoFindMany).toHaveBeenCalledWith({
      where: { installation: { githubInstallationId: BigInt(55555) } },
      select: { id: true },
    });
    expect(mockCachedFileDeleteMany).toHaveBeenCalledWith({ where: { repositoryId: 'r1' } });
    expect(mockCachedFileDeleteMany).toHaveBeenCalledWith({ where: { repositoryId: 'r2' } });
    expect(mockInstallationDeleteMany).toHaveBeenCalledWith({
      where: { githubInstallationId: BigInt(55555) },
    });
  });

  it('still deletes the installation when it has no repositories', async () => {
    mockRepoFindMany.mockResolvedValueOnce([]);

    const req = mockReq({
      headers: { 'x-github-event': 'installation' },
      body: { action: 'deleted', installation: { id: 55555, account: { login: 'my-org' } } },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockCachedFileDeleteMany).not.toHaveBeenCalled();
    expect(mockInstallationDeleteMany).toHaveBeenCalled();
  });
});

describe('WebhookController.handleGitHubEvent — installation_repositories', () => {
  const installationReposBody = (action: string, repos: unknown[]) => ({
    action,
    installation: { id: 55555 },
    [`repositories_${action}`]: repos,
  });

  it('clears cached code and deactivates a repository removed from the installation', async () => {
    mockInstallationFindUnique.mockResolvedValueOnce({ id: 'inst-1', userId: 'u-1' });
    mockRepoFindMany.mockResolvedValueOnce([{ id: 'r1' }]);

    const req = mockReq({
      headers: { 'x-github-event': 'installation_repositories' },
      body: installationReposBody('removed', [{ id: 123, full_name: 'o/r' }]),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockCachedFileDeleteMany).toHaveBeenCalledWith({ where: { repositoryId: 'r1' } });
    expect(mockRepoUpdateMany).toHaveBeenCalledWith({
      where: { githubRepoId: BigInt(123), installationId: 'inst-1' },
      data: { isActive: false },
    });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('removes only the event installation connection when accounts share a GitHub repository', async () => {
    const rows = [
      { id: 'removed', githubRepoId: 123n, installationId: 'inst-1', userId: 'u-1', isActive: true },
      { id: 'other-account', githubRepoId: 123n, installationId: 'inst-2', userId: 'u-2', isActive: true },
      { id: 'direct', githubRepoId: 123n, installationId: null, userId: 'u-3', isActive: true },
      { id: 'another-repo', githubRepoId: 456n, installationId: 'inst-1', userId: 'u-1', isActive: true },
    ];
    const matches = (row: typeof rows[number], where: any) => row.githubRepoId === where.githubRepoId &&
      (where.installationId === undefined || row.installationId === where.installationId);
    mockInstallationFindUnique.mockResolvedValueOnce({ id: 'inst-1', userId: 'u-1' });
    mockRepoFindMany.mockImplementationOnce(async ({ where }: any) => rows.filter(row => matches(row, where)));
    mockRepoUpdateMany.mockImplementationOnce(async ({ where }: any) => {
      const selected = rows.filter(row => matches(row, where));
      selected.forEach(row => { row.isActive = false; }); return { count: selected.length };
    });
    const res = mockRes();
    await WebhookController.handleGitHubEvent(mockReq({ headers: { 'x-github-event': 'installation_repositories' },
      body: installationReposBody('removed', [{ id: 123, full_name: 'o/r' }]) }), res);
    expect(rows.map(row => row.isActive)).toEqual([false, true, true, true]);
    expect(cancelDisconnectedReviews).toHaveBeenCalledExactlyOnceWith('removed');
    expect(mockCachedFileDeleteMany).toHaveBeenCalledExactlyOnceWith({ where: { repositoryId: 'removed' } });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('does not clear anything when repositories are added', async () => {
    mockInstallationFindUnique.mockResolvedValueOnce({ id: 'inst-1', userId: 'u-1' });
    mockRepoCreate.mockResolvedValueOnce({});

    const req = mockReq({
      headers: { 'x-github-event': 'installation_repositories' },
      body: installationReposBody('added', [{ id: 777, full_name: 'o/new', private: false }]),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockCachedFileDeleteMany).not.toHaveBeenCalled();
    expect(mockRepoCreate).toHaveBeenCalled();
  });
});

describe('WebhookController.handleGitHubEvent — marketplace_purchase', () => {
  it('no longer treats marketplace_purchase as a billing event', async () => {
    // Billing moved to Polar. A stale GitHub Marketplace delivery must not
    // touch plan state; it should fall through to the normal repo handling.
    const req = mockReq({
      headers: { 'x-github-event': 'marketplace_purchase' },
      body: {
        action: 'purchased',
        marketplace_purchase: {
          account: { id: 123, login: 'octocat' },
          plan: { id: 1, name: 'Indie Plan' },
        },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Invalid repository structure in payload',
    });
  });
});

describe('WebhookController.handleGitHubEvent — pull_request', () => {
  const baseRepo = { id: 'r1', userId: 'u-owner', isActive: true, isPrivate: false };
  const prBody = (action: string) => ({
    action,
    repository: { id: 123, full_name: 'o/r', private: false },
    pull_request: {
      number: 7,
      head: { sha: 'head-sha' },
      base: { sha: 'base-sha' },
    },
  });

  it('queues a PULL_REQUEST job when action is "opened"', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'job-1' });

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: prBody('opened'),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockJobCreate).toHaveBeenCalledWith({
      data: {
        repositoryId: 'r1',
        eventType: 'PULL_REQUEST',
        referenceId: '7',
        commitSha: 'head-sha',
        status: 'QUEUED',
      },
    });
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'analyze-PULL_REQUEST-7',
      expect.objectContaining({
        jobId: 'job-1',
        repositoryId: 'r1',
        userId: 'u-owner',
        fullName: 'o/r',
        eventType: 'PULL_REQUEST',
        referenceId: '7',
      }),
      { jobId: 'job-1' },
    );
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      status: 'QUEUED',
      jobId: 'job-1',
      message: expect.any(String),
    });
  });

  it('queues a job for action "synchronize" too', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'job-2' });

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: prBody('synchronize'),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockQueueAdd).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(202);
  });

  it('skips when action is "closed" / "labeled" etc.', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: prBody('closed'),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      status: 'SKIPPED',
      reason: 'action-closed-ignored',
    });
    expect(mockJobCreate).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });
});

describe('WebhookController.handleGitHubEvent — push', () => {
  it.each([
    { reason: 'branch-created', event: { ref: 'refs/heads/new-branch', created: true, before: '0'.repeat(40) } },
    { reason: 'branch-deleted', event: { ref: 'refs/heads/old-branch', deleted: true, after: '0'.repeat(40) } },
    { reason: 'tag-push', event: { ref: 'refs/tags/v1.0.0' } },
    { reason: 'branch-created', event: { ref: 'refs/tags/v1.0.0', created: true } },
    { reason: 'branch-deleted', event: { ref: 'refs/tags/v1.0.0', deleted: true, after: '0'.repeat(40) } },
  ])('ignores $reason pushes before creating a review or spending quota: $event', async ({ reason, event }) => {
    const res = mockRes();
    await WebhookController.handleGitHubEvent(mockReq({
      headers: { 'x-github-event': 'push' },
      body: {
        repository: { id: 123, full_name: 'o/r' }, installation: { id: 42 },
        before: 'before-sha', after: 'after-sha', created: false, deleted: false,
        ...event,
      },
    }), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason });
    expect(mockRepoFindMany).not.toHaveBeenCalled();
    expect(mockRepoCreate).not.toHaveBeenCalled();
    expect(mockFindPull).not.toHaveBeenCalled();
    expect(mockJobCreate).not.toHaveBeenCalled();
    expect(QuotaService.checkQuota).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('queues a PUSH job using the after SHA as referenceId', async () => {
    mockRepoFindFirst.mockResolvedValueOnce({ id: 'r1', userId: 'u-owner', isActive: true });
    mockJobCreate.mockResolvedValueOnce({ id: 'job-push-1' });

    const req = mockReq({
      headers: { 'x-github-event': 'push' },
      body: {
        repository: { id: 123, full_name: 'o/r' },
        after: 'after-sha',
        before: 'before-sha',
        ref: 'refs/heads/feature',
        created: false,
        deleted: false,
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

expect(mockJobCreate).toHaveBeenCalledWith({
          data: {
            repositoryId: 'r1',
            eventType: 'PUSH',
            referenceId: 'after-sha',
            commitSha: 'after-sha',
            status: 'QUEUED',
          },
        });
    expect(mockQueueAdd).toHaveBeenCalledWith(
      'analyze-PUSH-after-sha',
      expect.objectContaining({
        jobId: 'job-push-1',
        referenceId: 'after-sha',
      }),
      { jobId: 'job-push-1' },
    );
    expect(res.status).toHaveBeenCalledWith(202);
  });
});

describe('WebhookController.handleGitHubEvent — breaking path', () => {
  it('returns 400 when payload has no repository.full_name', async () => {
    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: { action: 'opened' },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: expect.stringMatching(/repository/i) });
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('skips unknown repos (not active in DB) with status 200', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(null);

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: {
        action: 'opened',
        repository: { id: 123, full_name: 'stranger/unregistered' },
        pull_request: { number: 1, head: { sha: 'h' }, base: { sha: 'b' } },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      status: 'SKIPPED',
      reason: 'inactive-repository',
    });
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('skips unsupported event types (e.g., "star")', async () => {
    mockRepoFindFirst.mockResolvedValueOnce({ id: 'r1', userId: 'u-owner', isActive: true });

    const req = mockReq({
      headers: { 'x-github-event': 'star' },
      body: { repository: { id: 123, full_name: 'o/r' } },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      status: 'SKIPPED',
      reason: 'unsupported-event-type',
    });
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('returns 500 when DB write fails', async () => {
    mockRepoFindFirst.mockResolvedValueOnce({ id: 'r1', userId: 'u-owner', isActive: true });
    mockJobCreate.mockRejectedValueOnce(new Error('DB exploded'));

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: {
        action: 'opened',
        repository: { id: 123, full_name: 'o/r' },
        pull_request: { number: 1, head: { sha: 'h' }, base: { sha: 'b' } },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal processing error' });
  });
});

describe('WebhookController idempotency — duplicate webhook deliveries', () => {
  const baseRepo = { id: 'r1', userId: 'u-owner', isActive: true, isPrivate: false };
  const prBody = () => ({
    action: 'synchronize',
    repository: { id: 123, full_name: 'o/r', private: false },
    pull_request: { number: 7, head: { sha: 'head-sha' }, base: { sha: 'base-sha' } },
  });

  const uniqueViolation = () => {
    const err = new Error('Unique constraint failed on the fields: (`commitSha`)') as Error & {
      code: string;
    };
    err.code = 'P2002';
    return err;
  };

  it('acknowledges a redelivered webhook with 200 and queues nothing', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockRejectedValueOnce(uniqueViolation());

    const req = mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prBody() });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'DUPLICATE' }),
    );
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('does not post duplicate comments: the second delivery never enqueues a job', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockRejectedValueOnce(uniqueViolation());

    const res = mockRes();
    await WebhookController.handleGitHubEvent(
      mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prBody() }),
      res,
    );

    expect(mockJobCreate).toHaveBeenCalledTimes(1);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('still reviews a genuinely new commit on the same PR', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'job-new' });

    const body = prBody();
    body.pull_request.head.sha = 'brand-new-sha'; // developer pushed again

    const req = mockReq({ headers: { 'x-github-event': 'pull_request' }, body });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(mockJobCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ commitSha: 'brand-new-sha' }),
    });
    expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(202);
  });

  it('detects a duplicate from the error message when no code is present', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint'));

    const req = mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prBody() });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('does not swallow unrelated database failures', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockRejectedValueOnce(new Error('connection terminated unexpectedly'));

    const req = mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prBody() });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe('WebhookController — retrying a saved review after enqueue failure', () => {
  const body = () => ({
    action: 'synchronize', repository: { id: 123, full_name: 'o/r', private: true },
    installation: { id: 555 },
    pull_request: { number: 7, head: { sha: 'head-sha' }, base: { sha: 'base-sha' } },
  });
  const pending = (overrides: Record<string, unknown> = {}) => ({
    id: 'saved-job', repositoryId: 'r1', status: 'QUEUED', eventType: 'PULL_REQUEST',
    referenceId: '7', commitSha: 'head-sha', quotaLedgerId: 'original-ledger', quotaRefundedAt: null,
    ...overrides,
  });
  const deliver = async () => {
    const res = mockRes();
    await WebhookController.handleGitHubEvent(mockReq({
      headers: { 'x-github-event': 'pull_request' }, body: body(),
    }), res);
    return res;
  };

  beforeEach(() => {
    mockRepoFindFirst.mockReset().mockResolvedValue({
      id: 'r1', userId: 'owner', installationId: 'inst', isActive: true, isPrivate: true,
    });
    mockJobFindFirst.mockResolvedValue(pending());
  });

  it('restores the same saved job after Redis rejects the original submission, without charging twice', async () => {
    const saved = pending();
    mockJobFindFirst.mockResolvedValueOnce(null).mockResolvedValue(saved);
    mockJobCreate.mockResolvedValueOnce(saved);
    mockQueueAdd.mockRejectedValueOnce(new Error('Redis temporarily unavailable'));

    expect((await deliver()).status).toHaveBeenCalledWith(500);
    // The original reservation has filled the user's last quota slot.
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({ allowed: false, usage: { current: 50, limit: 50 } } as any);
    const retry = await deliver();

    expect(retry.status).toHaveBeenCalledWith(200);
    expect(retry.json).toHaveBeenCalledWith({ status: 'DUPLICATE', jobId: 'saved-job' });
    expect(mockJobCreate).toHaveBeenCalledTimes(1);
    expect(QuotaService.checkQuota).toHaveBeenCalledTimes(1);
    expect(QuotaService.reserveReview).toHaveBeenCalledExactlyOnceWith('inst', true, 'owner', 'saved-job');
    expect(mockQueueAdd).toHaveBeenCalledTimes(2);
    expect(mockQueueAdd.mock.calls[1]).toEqual(mockQueueAdd.mock.calls[0]);
    expect(mockQueueAdd).toHaveBeenLastCalledWith('analyze-PULL_REQUEST-7', expect.objectContaining({
      jobId: 'saved-job', repositoryId: 'r1', userId: 'owner',
      payloadSnapshot: { headSha: 'head-sha', baseSha: 'base-sha' },
    }), { jobId: 'saved-job' });
  });

  it('leaves a review already present in Redis alone', async () => {
    mockQueueGetJob.mockResolvedValue({ id: 'saved-job' });
    await deliver();
    expect(mockQueueGetJob).toHaveBeenCalledWith('saved-job');
    expect(mockQueueAdd).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });

  it('refreshes the queued review so a stale recovery snapshot cannot fail it while re-enqueueing', async () => {
    await deliver();
    expect(mockJobUpdateMany).toHaveBeenCalledWith({
      where: { id: 'saved-job', status: 'QUEUED', quotaLedgerId: 'original-ledger', quotaRefundedAt: null },
      data: { updatedAt: expect.any(Date) },
    });
    expect(mockJobUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(mockQueueAdd.mock.invocationCallOrder[0]!);
  });

  it('does not enqueue if the review advances or is cancelled during the Redis lookup', async () => {
    mockJobUpdateMany.mockResolvedValueOnce({ count: 0 });
    await deliver();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it.each(['FETCHING', 'ANALYZING', 'GENERATING', 'POSTING', 'RETRYING', 'COMPLETED', 'FAILED', 'SKIPPED', 'CANCELLED', 'TIMEOUT'])(
    'never re-enqueues a %s review', async status => {
      mockJobFindFirst.mockResolvedValue(pending({ status }));
      const res = await deliver();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(mockQueueGetJob).not.toHaveBeenCalled();
      expect(mockQueueAdd).not.toHaveBeenCalled();
      expect(QuotaService.reserveReview).not.toHaveBeenCalled();
    },
  );

  it.each([
    { quotaLedgerId: null }, { quotaRefundedAt: new Date() },
    { eventType: 'PUSH', referenceId: 'head-sha' }, { referenceId: '8' },
  ])('does not bypass quota or replace another review range: %j', async overrides => {
    mockJobFindFirst.mockResolvedValue(pending(overrides));
    await deliver();
    expect(mockQueueGetJob).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it.each(['read', 'add'])('returns 500 if Redis is still unavailable during queue %s, so redelivery can retry', async operation => {
    if (operation === 'read') mockQueueGetJob.mockRejectedValueOnce(new Error('Redis unavailable'));
    else mockQueueAdd.mockRejectedValueOnce(new Error('Redis unavailable'));
    const res = await deliver();
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal processing error' });
    expect(QuotaService.checkQuota).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });

  it('also restores pending work found through the legacy uniqueness-conflict path', async () => {
    mockJobFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(pending());
    mockJobCreate.mockRejectedValueOnce(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    const res = await deliver();
    expect(res.json).toHaveBeenCalledWith({ status: 'DUPLICATE', jobId: 'saved-job' });
    expect(mockQueueAdd).toHaveBeenCalledOnce();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });
});

describe('WebhookController idempotency — payloads with no head SHA', () => {
  // PostgreSQL treats NULLs as distinct inside a unique constraint, so a row
  // persisted with commitSha = NULL can never conflict with another one. Before
  // this was handled, a delivery arriving without a head SHA bypassed the index
  // entirely: every redelivery queued another job and charged the quota again.
  const baseRepo = { id: 'r1', userId: 'u-owner', isActive: true, isPrivate: false };

  const prWithoutSha = () => ({
    action: 'synchronize',
    repository: { id: 123, full_name: 'o/r', private: false },
    pull_request: { number: 7, base: { sha: 'base-sha' } },
  });

  const pushWithoutSha = () => ({
    repository: { id: 123, full_name: 'o/r', private: false },
    before: 'old-sha',
  });

  it('skips a pull_request delivery whose head SHA is missing', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: prWithoutSha(),
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'missing-head-sha' });
  });

  it('never enqueues a review for a SHA-less delivery', async () => {
    // The whole point: no second review, no second quota charge.
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    const res = mockRes();
    await WebhookController.handleGitHubEvent(
      mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prWithoutSha() }),
      res,
    );

    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('skips a push delivery with no after SHA', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    const req = mockReq({ headers: { 'x-github-event': 'push' }, body: pushWithoutSha() });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('records why the review was declined so it is visible in history', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    await WebhookController.handleGitHubEvent(
      mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prWithoutSha() }),
      mockRes(),
    );

    expect(mockJobCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        repositoryId: 'r1',
        eventType: 'PULL_REQUEST',
        referenceId: '7',
        status: 'SKIPPED',
        results: expect.objectContaining({ reason: 'missing-head-sha' }),
      }),
    });
  });

  it('does not record a QUEUED row, so the review is never mistaken for real', async () => {
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    await WebhookController.handleGitHubEvent(
      mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prWithoutSha() }),
      mockRes(),
    );

    expect(mockJobCreate).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'QUEUED' }) }),
    );
  });

  it('still reviews normally when the head SHA is present', async () => {
    // Guard against the guard: the happy path must be untouched.
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'job-1' });

    const req = mockReq({
      headers: { 'x-github-event': 'pull_request' },
      body: {
        action: 'synchronize',
        repository: { id: 123, full_name: 'o/r', private: false },
        pull_request: { number: 7, head: { sha: 'head-sha' }, base: { sha: 'base-sha' } },
      },
    });
    const res = mockRes();

    await WebhookController.handleGitHubEvent(req, res);

    expect(res.status).toHaveBeenCalledWith(202);
    expect(mockQueueAdd).toHaveBeenCalled();
  });

  it('returns 200 rather than 500 so GitHub does not retry the unresolvable payload', async () => {
    // A non-2xx would make GitHub redeliver forever, which is exactly the loop
    // the idempotency work is meant to stop.
    mockRepoFindFirst.mockResolvedValueOnce(baseRepo);
    mockJobCreate.mockResolvedValueOnce({ id: 'skipped-1' });

    const res = mockRes();
    await WebhookController.handleGitHubEvent(
      mockReq({ headers: { 'x-github-event': 'pull_request' }, body: prWithoutSha() }),
      res,
    );

    expect(res.status).not.toHaveBeenCalledWith(500);
  });
});

describe('WebhookController — one automatic review per repository/commit', () => {
  let rows: any[];
  const repo = { id: 'r1', userId: 'owner', installationId: 'inst', isActive: true, isPrivate: true };
  const pr = { number: 7, head: { sha: 'head-sha' }, base: { sha: 'pr-base-sha' } };
  const pushBody = () => ({
    repository: { id: 123, full_name: 'o/r', private: true }, installation: { id: 555 },
    ref: 'refs/heads/feature/nested', before: 'previous-push-sha', after: 'head-sha',
  });
  const prBody = () => ({ ...pushBody(), action: 'synchronize', pull_request: pr });
  const deliver = async (event: string, body: any) => {
    const res = mockRes();
    await WebhookController.handleGitHubEvent(mockReq({ headers: { 'x-github-event': event }, body }), res);
    return res;
  };

  beforeEach(() => {
    rows = [];
    mockRepoFindFirst.mockReset().mockResolvedValue(repo);
    mockJobCreate.mockReset().mockImplementation(async ({ data }: any) => {
      const row = { id: `job-${rows.length + 1}`, ...data };
      rows.push(row);
      return row;
    });
    mockJobFindFirst.mockImplementation(async ({ where }: any) => rows.find(row =>
      row.repositoryId === where.repositoryId && row.commitSha === where.commitSha) ?? null);
    mockJobUpdate.mockImplementation(async ({ where, data }: any) => {
      const row = rows.find(row => row.id === where.id);
      Object.assign(row, data); return row;
    });
    mockFindPull.mockResolvedValue(pr);
  });

  it.each(['push-first', 'pr-first', 'concurrent'])(
    'queues one PR review and reserves quota once when deliveries are %s', async order => {
      const deliveries: [string, any][] = order === 'pr-first'
        ? [['pull_request', prBody()], ['push', pushBody()]]
        : [['push', pushBody()], ['pull_request', prBody()]];
      const responses = order === 'concurrent'
        ? await Promise.all(deliveries.map(([event, body]) => deliver(event, body)))
        : [await deliver(...deliveries[0]!), await deliver(...deliveries[1]!)];
      expect(responses.map(response => response.status.mock.calls[0]![0]).sort()).toEqual([200, 202]);
      expect(responses.some(response => response.json.mock.calls[0]![0].status === 'DUPLICATE')).toBe(true);
      expect(mockJobCreate).toHaveBeenCalledTimes(1);
      expect(QuotaService.checkQuota).toHaveBeenCalledTimes(1);
      expect(QuotaService.reserveReview).toHaveBeenCalledExactlyOnceWith('inst', true, 'owner', 'job-1');
      expect(mockQueueAdd).toHaveBeenCalledExactlyOnceWith('analyze-PULL_REQUEST-7', expect.objectContaining({
        eventType: 'PULL_REQUEST', referenceId: '7', githubInstallationId: '555',
        payloadSnapshot: { headSha: 'head-sha', baseSha: 'pr-base-sha' },
      }), { jobId: 'job-1' });
      expect(mockFindPull).toHaveBeenCalledWith('o', 'r', 'feature/nested', 'head-sha', 123);
    },
  );

  it('does not charge a PR after an earlier standalone push review', async () => {
    mockFindPull.mockResolvedValue(null);
    await deliver('push', pushBody());
    const second = await deliver('pull_request', prBody());
    expect(second.json).toHaveBeenCalledWith({ status: 'DUPLICATE', jobId: 'job-1' });
    expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    expect(QuotaService.reserveReview).toHaveBeenCalledTimes(1);
  });

  it('keeps push-only reviews when the branch has no open PR', async () => {
    mockFindPull.mockResolvedValue(null);
    await deliver('push', pushBody());
    expect(mockQueueAdd).toHaveBeenCalledWith('analyze-PUSH-head-sha', expect.objectContaining({
      eventType: 'PUSH', payloadSnapshot: { headSha: 'head-sha', baseSha: 'previous-push-sha' },
    }), { jobId: 'job-1' });
  });

  it('still reviews a new commit on the same PR', async () => {
    await deliver('pull_request', prBody());
    await deliver('pull_request', { ...prBody(), pull_request: { ...pr, head: { sha: 'new-head' } } });
    expect(mockQueueAdd).toHaveBeenCalledTimes(2);
    expect(QuotaService.reserveReview).toHaveBeenCalledTimes(2);
  });

  it('allows the same SHA in another connected repository', async () => {
    await deliver('pull_request', prBody());
    mockRepoFindFirst.mockResolvedValue({ ...repo, id: 'r2' });
    await deliver('pull_request', prBody());
    expect(mockQueueAdd).toHaveBeenCalledTimes(2);
    expect(QuotaService.reserveReview).toHaveBeenCalledTimes(2);
  });

  it('recognizes a duplicate even after its first reservation exhausts quota', async () => {
    await deliver('pull_request', prBody());
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({ allowed: false, usage: { current: 50, limit: 50 } } as any);
    const duplicate = await deliver('push', pushBody());
    expect(duplicate.json).toHaveBeenCalledWith({ status: 'DUPLICATE', jobId: 'job-1' });
    expect(QuotaService.checkQuota).toHaveBeenCalledTimes(1);
    expect(mockIssueComment).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).toHaveBeenCalledTimes(1);
  });

  it('records one skipped job and posts one quota notice for duplicate blocked deliveries', async () => {
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({
      allowed: false, reason: 'limit reached', usage: { current: 50, limit: 50 },
    } as any);
    await deliver('push', pushBody());
    const duplicate = await deliver('pull_request', prBody());
    expect(duplicate.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'quota-exceeded', usage: { current: 50, limit: 50 } });
    expect(mockJobCreate).toHaveBeenCalledTimes(1);
    expect(mockJobUpdate).toHaveBeenCalledWith({ where: { id: 'job-1' }, data: {
      status: 'SKIPPED', results: { reason: 'quota-exceeded', details: 'limit reached' },
    } });
    expect(mockIssueComment).toHaveBeenCalledTimes(1);
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('posts one notice for 20 different commits on the same PR, even when they arrive concurrently', async () => {
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({
      allowed: false, reason: 'limit reached', usage: { current: 50, limit: 50, billingMonth: '2026-10' },
    } as any);
    await Promise.all(Array.from({ length: 20 }, (_, index) => deliver('pull_request', {
      ...prBody(), pull_request: { ...pr, head: { sha: `head-${index}` } },
    })));
    expect(mockJobCreate).toHaveBeenCalledTimes(20);
    expect(mockIssueComment).toHaveBeenCalledTimes(1);
    expect(mockNoticeCreate).toHaveBeenCalledWith({ data: { githubRepoId: 123n, pullNumber: 7, billingMonth: '2026-10' } });
    expect(rows.every(row => row.status === 'SKIPPED')).toBe(true);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('allows a new notice on another PR and when the billing month changes', async () => {
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({
      allowed: false, usage: { current: 50, limit: 50, billingMonth: '2026-10' },
    } as any);
    await deliver('pull_request', prBody());
    await deliver('pull_request', { ...prBody(), pull_request: { ...pr, number: 8, head: { sha: 'other-head' } } });
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({
      allowed: false, usage: { current: 50, limit: 50, billingMonth: '2026-11' },
    } as any);
    await deliver('pull_request', prBody());
    expect(mockIssueComment).toHaveBeenCalledTimes(3);
  });

  it('reviews the same blocked commit after an upgrade without creating another job or notice', async () => {
    vi.mocked(QuotaService.checkQuota).mockResolvedValueOnce({
      allowed: false, reason: 'limit reached', usage: { current: 50, limit: 50 },
    } as any);
    await deliver('pull_request', prBody());
    expect(rows[0].status).toBe('SKIPPED');
    vi.mocked(QuotaService.checkQuota).mockResolvedValue({
      allowed: true, usage: { current: 50, limit: null, tier: 'INDIE', billingMonth: '2026-10' },
    } as any);
    const retries = await Promise.all([deliver('pull_request', prBody()), deliver('push', pushBody())]);
    expect(retries.map(res => res.status.mock.calls[0]![0]).sort()).toEqual([200, 202]);
    expect(mockJobCreate).toHaveBeenCalledTimes(1);
    expect(QuotaService.reserveReview).toHaveBeenCalledExactlyOnceWith('inst', true, 'owner', 'job-1');
    expect(mockQueueAdd).toHaveBeenCalledExactlyOnceWith('analyze-PULL_REQUEST-7', expect.objectContaining({ jobId: 'job-1' }), { jobId: 'job-1' });
    expect(mockIssueComment).toHaveBeenCalledTimes(1);
    expect(rows[0].status).toBe('QUEUED');
    expect(rows[0].results).not.toHaveProperty('reason');
  });

  it('still checks the atomic reservation when a previously blocked commit is retried', async () => {
    vi.mocked(QuotaService.checkQuota).mockResolvedValueOnce({
      allowed: false, usage: { current: 50, limit: 50 },
    } as any);
    await deliver('pull_request', prBody());
    vi.mocked(QuotaService.reserveReview).mockResolvedValueOnce({
      allowed: false, reason: 'last slot was taken', usage: { current: 50, limit: 50 },
    } as any);
    const retry = await deliver('pull_request', prBody());
    expect(retry.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'SKIPPED', reason: 'quota-exceeded' }));
    expect(rows[0].status).toBe('SKIPPED');
    expect(mockIssueComment).toHaveBeenCalledTimes(1);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('uses the same monthly notice guard when the first atomic reservation denies the review', async () => {
    vi.mocked(QuotaService.reserveReview).mockResolvedValue({
      allowed: false, reason: 'last slot was taken', usage: { current: 50, limit: 50 },
    } as any);
    await deliver('pull_request', prBody());
    await deliver('pull_request', { ...prBody(), pull_request: { ...pr, head: { sha: 'second-head' } } });
    expect(mockIssueComment).toHaveBeenCalledTimes(1);
    expect(rows.every(row => row.status === 'SKIPPED')).toBe(true);
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it('fails without charging when the GitHub PR lookup is unavailable', async () => {
    mockFindPull.mockRejectedValueOnce(new Error('GitHub unavailable'));
    const res = await deliver('push', pushBody());
    expect(res.status).toHaveBeenCalledWith(500);
    expect(mockJobCreate).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
  });
});

describe('WebhookController — concurrent automatic repository registration', () => {
  const installation = { id: 'inst-1', githubInstallationId: 555n, userId: 'owner' };
  const repository = {
    id: 'new-repo', userId: 'owner', installationId: 'inst-1', githubRepoId: 123n,
    fullName: 'o/r', isPrivate: true, isActive: true, installation,
  };
  const conflict = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
  let jobs: any[];
  const deliver = async (sha = 'head', event = 'pull_request') => {
    const res = mockRes();
    await WebhookController.handleGitHubEvent(mockReq({
      headers: { 'x-github-event': event },
      body: {
        action: 'synchronize', repository: { id: 123, full_name: 'o/r', private: true },
        installation: { id: 555 }, ref: 'refs/heads/topic', after: sha, before: 'base',
        pull_request: { number: 7, head: { sha }, base: { sha: 'base' } },
      },
    }), res);
    return res;
  };

  beforeEach(() => {
    jobs = [];
    mockRepoFindMany.mockReset().mockResolvedValue([]);
    mockRepoCreate.mockReset().mockResolvedValue(repository);
    mockRepoFindUnique.mockReset().mockResolvedValue(repository);
    mockInstallationFindUnique.mockReset().mockResolvedValue(installation);
    mockJobCreate.mockReset().mockImplementation(async ({ data }: any) => {
      const row = { id: `registered-job-${jobs.length + 1}`, ...data };
      jobs.push(row); return row;
    });
    mockJobFindFirst.mockImplementation(async ({ where }: any) => jobs.find(row =>
      row.repositoryId === where.repositoryId && row.commitSha === where.commitSha) ?? null);
  });

  it('still registers and queues an ordinary first delivery', async () => {
    const res = await deliver();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(mockRepoCreate).toHaveBeenCalledWith({ data: {
      userId: 'owner', installationId: 'inst-1', githubRepoId: 123n,
      fullName: 'o/r', isPrivate: true, isActive: true,
    }, include: { installation: true } });
    expect(mockRepoFindUnique).not.toHaveBeenCalled();
    expect(mockQueueAdd).toHaveBeenCalledOnce();
  });

  it.each([false, true])('recovers simultaneous inserts without losing a review; same commit=%s', async sameCommit => {
    let release!: () => void;
    const bothLookups = new Promise<void>(resolve => { release = resolve; });
    let lookups = 0;
    // Both initial reads have observed no row before either insert can start.
    mockRepoFindMany.mockImplementation(async () => {
      if (++lookups === 2) release();
      await bothLookups;
      return [];
    });
    let inserted = false;
    mockRepoCreate.mockImplementation(async () => {
      if (inserted) throw conflict();
      inserted = true;
      return repository;
    });
    const responses = await Promise.all([deliver('head-1'), deliver(sameCommit ? 'head-1' : 'head-2', 'push')]);
    expect(responses.map(res => res.status.mock.calls[0]![0]).sort()).toEqual(sameCommit ? [200, 202] : [202, 202]);
    expect(mockRepoCreate).toHaveBeenCalledTimes(2);
    expect(mockRepoFindUnique).toHaveBeenCalledExactlyOnceWith({
      where: { installationId_githubRepoId: { installationId: 'inst-1', githubRepoId: 123n } },
      include: { installation: true },
    });
    expect(mockJobCreate).toHaveBeenCalledTimes(sameCommit ? 1 : 2);
    expect(mockQueueAdd).toHaveBeenCalledTimes(sameCommit ? 1 : 2);
    expect(QuotaService.reserveReview).toHaveBeenCalledTimes(sameCommit ? 1 : 2);
    expect(jobs.map(row => row.commitSha).sort()).toEqual(sameCommit ? ['head-1'] : ['head-1', 'head-2']);
    expect(jobs.every(row => row.repositoryId === 'new-repo')).toBe(true);
  });

  it('keeps the recovered row scoped to the installation and preserves quota ownership', async () => {
    mockRepoCreate.mockRejectedValueOnce(conflict());
    const res = await deliver();
    expect(res.status).toHaveBeenCalledWith(202);
    expect(QuotaService.reserveReview).toHaveBeenCalledExactlyOnceWith('inst-1', true, 'owner', 'registered-job-1');
    expect(mockQueueAdd).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      repositoryId: 'new-repo', installationId: 'inst-1', githubInstallationId: '555', userId: 'owner',
    }), { jobId: 'registered-job-1' });
    expect(mockRepoUpdate).not.toHaveBeenCalled();
  });

  it('does not reactivate an inactive row found after the conflict', async () => {
    mockRepoCreate.mockRejectedValueOnce(conflict());
    mockRepoFindUnique.mockResolvedValueOnce({ ...repository, isActive: false });
    const res = await deliver();
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'inactive-repository' });
    expect(mockRepoUpdate).not.toHaveBeenCalled();
    expect(mockJobCreate).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });

  it.each(['repository', 'installation'])('refuses changed %s ownership during conflict recovery', async changed => {
    mockRepoCreate.mockRejectedValueOnce(conflict());
    mockRepoFindUnique.mockResolvedValueOnce(changed === 'repository'
      ? { ...repository, userId: 'other-user' }
      : { ...repository, installation: { ...installation, userId: 'other-user' } });
    const res = await deliver();
    expect(res.json).toHaveBeenCalledWith({ status: 'SKIPPED', reason: 'repository-ownership-mismatch' });
    expect(mockRepoUpdate).not.toHaveBeenCalled();
    expect(mockJobCreate).not.toHaveBeenCalled();
    expect(mockQueueAdd).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });

  it.each([new Error('Database connection lost'), Object.assign(new Error('already exists'), { code: 'P2003' })])(
    'propagates unrelated insert failures without trying to recover another row', async error => {
      mockRepoCreate.mockRejectedValueOnce(error);
      const res = await deliver();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(mockRepoFindUnique).not.toHaveBeenCalled();
      expect(mockQueueAdd).not.toHaveBeenCalled();
      expect(QuotaService.reserveReview).not.toHaveBeenCalled();
    },
  );

  it('does not acknowledge an unrecoverable conflict as a successfully handled review', async () => {
    mockRepoCreate.mockRejectedValueOnce(conflict());
    mockRepoFindUnique.mockResolvedValueOnce(null);
    const res = await deliver();
    expect(res.status).toHaveBeenCalledWith(500);
    expect(mockQueueAdd).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });

  it('propagates a database failure while reading the winning row', async () => {
    mockRepoCreate.mockRejectedValueOnce(conflict());
    mockRepoFindUnique.mockRejectedValueOnce(new Error('Read unavailable'));
    const res = await deliver();
    expect(res.status).toHaveBeenCalledWith(500);
    expect(mockQueueAdd).not.toHaveBeenCalled();
    expect(QuotaService.reserveReview).not.toHaveBeenCalled();
  });
});
