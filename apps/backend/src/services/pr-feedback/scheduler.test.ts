import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({ db: {
  prFeedbackSync: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  prFeedbackSignal: { findMany: vi.fn(), deleteMany: vi.fn() },
  repository: { findFirst: vi.fn(), findMany: vi.fn() },
} as any }));
vi.mock('../../config/prisma', () => ({ default: db }));

import { feedbackTrigger, purgeExpiredPrFeedback, runDuePrFeedbackSyncs, schedulePrFeedbackForCommentEvent, schedulePrFeedbackFromWebhook, schedulePrFeedbackSync, SCHEDULE } from './scheduler';

const now = new Date('2026-11-22T10:00:00Z');
const pr = (action: string, extra: any = {}) => ({ action, pull_request: { number: 7 }, sender: { type: 'User', login: 'alice' }, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  db.prFeedbackSync.updateMany.mockResolvedValue({ count: 1 });
  db.prFeedbackSync.deleteMany.mockResolvedValue({ count: 1 });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('feedback triggers', () => {
  it('maps PR lifecycle events to a delayed or debounced sync', () => {
    expect(feedbackTrigger('pull_request', pr('opened'))).toEqual({ prNumber: 7, delayMs: SCHEDULE.firstPollMs, reason: 'pull_request.opened' });
    expect(feedbackTrigger('pull_request', pr('synchronize'))).toMatchObject({ delayMs: SCHEDULE.debounceMs });
    expect(feedbackTrigger('pull_request', pr('closed'))).toMatchObject({ reason: 'pull_request.closed' });
    expect(feedbackTrigger('pull_request', pr('labeled'))).toBeNull();
  });
  it('maps thread resolution and human replies, but not bot activity', () => {
    expect(feedbackTrigger('pull_request_review_thread', pr('resolved'))).toMatchObject({ reason: 'review_thread.resolved' });
    expect(feedbackTrigger('pull_request_review_thread', pr('unresolved'))).toMatchObject({ reason: 'review_thread.unresolved' });
    expect(feedbackTrigger('pull_request_review_comment', pr('created', { comment: { in_reply_to_id: 5 } }))).toMatchObject({ prNumber: 7 });
    expect(feedbackTrigger('pull_request_review_comment', pr('created', { comment: {} }))).toBeNull();
    expect(feedbackTrigger('pull_request_review_comment', pr('created', { comment: { in_reply_to_id: 5 }, sender: { type: 'Bot', login: 'x' } }))).toBeNull();
    expect(feedbackTrigger('pull_request_review_thread', pr('resolved', { sender: { type: 'User', login: 'ci[bot]' } }))).toBeNull();
  });
  it('rejects malformed payloads and unrelated events', () => {
    expect(feedbackTrigger('pull_request', { action: 'synchronize' })).toBeNull();
    expect(feedbackTrigger('pull_request', { action: 'synchronize', pull_request: { number: -1 } })).toBeNull();
    expect(feedbackTrigger('push', pr('synchronize'))).toBeNull();
    expect(feedbackTrigger('issue_comment', pr('created'))).toBeNull();
  });
});

describe('scheduling', () => {
  it('creates one row per PR and only ever moves it earlier', async () => {
    db.prFeedbackSync.findUnique.mockResolvedValueOnce(null);
    await schedulePrFeedbackSync('repo', { prNumber: 7, delayMs: 60_000, reason: 'r' }, now);
    expect(db.prFeedbackSync.create).toHaveBeenCalledWith({ data: { repositoryId: 'repo', prNumber: 7, reason: 'r', dueAt: new Date(now.getTime() + 60_000) } });
    db.prFeedbackSync.findUnique.mockResolvedValueOnce({ id: 's', dueAt: new Date(now.getTime() + 30_000) });
    await schedulePrFeedbackSync('repo', { prNumber: 7, delayMs: 60_000, reason: 'again' }, now);
    expect(db.prFeedbackSync.updateMany).toHaveBeenLastCalledWith({ where: { id: 's' }, data: { reason: 'again', refreshes: 0, attempts: 0 } });
    db.prFeedbackSync.findUnique.mockResolvedValueOnce({ id: 's', dueAt: new Date(now.getTime() + 6 * 3600_000) });
    await schedulePrFeedbackSync('repo', { prNumber: 7, delayMs: 60_000, reason: 'sooner' }, now);
    expect(db.prFeedbackSync.updateMany.mock.lastCall[0].data.dueAt).toEqual(new Date(now.getTime() + 60_000));
  });
  it('recovers from a concurrent create', async () => {
    db.prFeedbackSync.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 's', dueAt: now });
    db.prFeedbackSync.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await schedulePrFeedbackSync('repo', { prNumber: 7, delayMs: 1, reason: 'r' }, now);
    expect(db.prFeedbackSync.updateMany).toHaveBeenCalled();
  });
  it('never throws from the webhook path and respects the operator switch', async () => {
    db.prFeedbackSync.findUnique.mockRejectedValueOnce(new Error('db down'));
    expect(await schedulePrFeedbackFromWebhook('pull_request', pr('synchronize'), { id: 'repo' })).toBe(false);
    vi.stubEnv('REVIEW_PR_FEEDBACK_ENABLED', 'false');
    expect(await schedulePrFeedbackFromWebhook('pull_request', pr('synchronize'), { id: 'repo' })).toBe(false);
    vi.stubEnv('REVIEW_PR_FEEDBACK_ENABLED', 'maybe');
    expect(await schedulePrFeedbackFromWebhook('pull_request', pr('synchronize'), { id: 'repo' })).toBe(false);
    expect(db.prFeedbackSync.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('review comment replies handled by PR chat first', () => {
  const reply = (extra: any = {}) => ({ ...pr('created'), comment: { in_reply_to_id: 5 }, repository: { id: 42 }, installation: { id: 3 }, ...extra });
  it('resolves the connected repository with installation scoping and schedules a sync', async () => {
    db.repository.findMany.mockResolvedValueOnce([{ id: 'repo' }]);
    db.prFeedbackSync.findUnique.mockResolvedValueOnce(null);
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply())).toBe(true);
    expect(db.repository.findMany).toHaveBeenCalledWith({ where: { githubRepoId: 42n, isActive: true, installation: { githubInstallationId: 3n } },
      select: { id: true }, take: 2 });
    expect(db.prFeedbackSync.create).toHaveBeenCalledWith({ data: expect.objectContaining({ repositoryId: 'repo', prNumber: 7 }) });
  });
  it('does nothing for ambiguous or unknown repositories, non-replies and bots', async () => {
    db.repository.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]);
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply())).toBe(false);
    db.repository.findMany.mockResolvedValueOnce([]);
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply())).toBe(false);
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply({ comment: {} }))).toBe(false);
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply({ sender: { type: 'Bot', login: 'x' } }))).toBe(false);
    expect(db.repository.findMany).toHaveBeenCalledTimes(2);
    expect(db.prFeedbackSync.create).not.toHaveBeenCalled();
  });
  it('never throws', async () => {
    db.repository.findMany.mockRejectedValueOnce(new Error('db down'));
    expect(await schedulePrFeedbackForCommentEvent('pull_request_review_comment', reply())).toBe(false);
  });
});

describe('due sync runner', () => {
  const row = (over: any = {}) => ({ id: 's', repositoryId: 'repo', prNumber: 7, dueAt: now, attempts: 0, refreshes: 0, claimToken: null, ...over });
  const source = vi.fn(async () => ({}) as any);

  it('claims, syncs and schedules a bounded follow-up poll for an open PR', async () => {
    db.prFeedbackSync.findMany.mockResolvedValue([row()]);
    db.repository.findFirst.mockResolvedValue({ id: 'repo', installation: null });
    const run = vi.fn(async () => ({ status: 'synced' as const, written: 1, removed: 0, open: true }));
    expect(await runDuePrFeedbackSyncs(source, run, () => now)).toBe(1);
    expect(db.prFeedbackSync.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: SCHEDULE.batch }));
    expect(run).toHaveBeenCalledWith('repo', 7, {});
    const settle = db.prFeedbackSync.updateMany.mock.calls[1][0];
    expect(settle.data).toMatchObject({ dueAt: new Date(now.getTime() + SCHEDULE.refreshMs), refreshes: 1, claimToken: null });
  });
  it('deletes the row after a merged PR or the last refresh', async () => {
    db.prFeedbackSync.findMany.mockResolvedValue([row({ refreshes: SCHEDULE.maxRefreshes })]);
    db.repository.findFirst.mockResolvedValue({ id: 'repo', installation: null });
    await runDuePrFeedbackSyncs(source, vi.fn(async () => ({ status: 'synced' as const, written: 0, removed: 0, open: true })), () => now);
    expect(db.prFeedbackSync.deleteMany).toHaveBeenCalled();
  });
  it('skips rows another worker claimed first', async () => {
    db.prFeedbackSync.findMany.mockResolvedValue([row()]);
    db.prFeedbackSync.updateMany.mockResolvedValueOnce({ count: 0 });
    const run = vi.fn();
    expect(await runDuePrFeedbackSyncs(source, run, () => now)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });
  it('waits for GitHub after a rate limit and backs off on other errors', async () => {
    db.prFeedbackSync.findMany.mockResolvedValue([row()]);
    db.repository.findFirst.mockResolvedValue({ id: 'repo', installation: null });
    const retryAt = now.getTime() + 3600_000;
    await runDuePrFeedbackSyncs(source, vi.fn(async () => { throw Object.assign(new Error('x'), { retryAt }); }), () => now);
    expect(db.prFeedbackSync.updateMany.mock.calls[1][0].data).toMatchObject({ dueAt: new Date(retryAt), lastResult: 'github-rate-limited' });
    db.prFeedbackSync.updateMany.mockClear();
    await runDuePrFeedbackSyncs(source, vi.fn(async () => { throw new Error('boom'); }), () => now);
    expect(db.prFeedbackSync.updateMany.mock.calls[1][0].data).toMatchObject({ attempts: 1, lastResult: 'retrying' });
  });
  it('gives up after the maximum attempts', async () => {
    db.prFeedbackSync.findMany.mockResolvedValue([row({ attempts: SCHEDULE.maxAttempts - 1 })]);
    db.repository.findFirst.mockResolvedValue({ id: 'repo', installation: null });
    await runDuePrFeedbackSyncs(source, vi.fn(async () => { throw new Error('boom'); }), () => now);
    expect(db.prFeedbackSync.deleteMany).toHaveBeenCalled();
  });
  it('does nothing when the operator turned the feature off', async () => {
    vi.stubEnv('REVIEW_PR_FEEDBACK_ENABLED', 'false');
    expect(await runDuePrFeedbackSyncs(source, vi.fn(), () => now)).toBe(0);
    expect(db.prFeedbackSync.findMany).not.toHaveBeenCalled();
  });
});

describe('retention', () => {
  it('deletes a bounded batch of signals older than the history window', async () => {
    db.prFeedbackSignal.findMany.mockResolvedValue([{ id: 'a' }]);
    expect(await purgeExpiredPrFeedback()).toBe(1);
    expect(db.prFeedbackSignal.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 1000 }));
    expect(db.prFeedbackSignal.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['a'] } } });
  });
});
