import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, store } = vi.hoisted(() => {
  const store: any[] = [];
  let seq = 0;
  const match = (row: any, where: any = {}) => Object.entries(where).every(([k, v]: [string, any]) =>
    v && typeof v === 'object' && 'in' in v ? v.in.includes(row[k]) : row[k] === v);
  const db: any = {
    repository: { findFirst: vi.fn() },
    reviewDeliveryPlan: { findMany: vi.fn() },
    findingOccurrence: { findMany: vi.fn() },
    prFeedbackSignal: {
      findMany: vi.fn(async ({ where }: any) => store.filter(r => match(r, where)).map(r => ({ ...r }))),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const { deliveryId, signalKey } = where.deliveryId_signalKey;
        const row = store.find(r => r.deliveryId === deliveryId && r.signalKey === signalKey);
        if (row) Object.assign(row, update); else store.push({ id: `sig-${++seq}`, ...create });
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = store.length;
        for (let i = store.length - 1; i >= 0; i--) if (match(store[i], where.id ? { id: where.id } : where)) store.splice(i, 1);
        return { count: before - store.length };
      }),
    },
  };
  db.$transaction = vi.fn(async (fn: any) => fn(db));
  return { db, store };
});
vi.mock('../../config/prisma', () => ({ default: db }));

import { actorKey, buildDesiredSignals, syncPullRequestFeedback, type DeliveryContext, type GitHubSnapshot } from './sync.service';
import { findingIdentity } from '../historical/occurrence.service';
import type { PrFeedbackGitHub, ReviewThread } from './github-source';
import type { AiSuggestion } from '../ai/finding-taxonomy';

const BOT = '999';
const style: AiSuggestion = { filePath: 'src/a.ts', lineNumber: 10, agentType: 'STYLE', priority: 'LOW', issue: 'Name is unclear', suggestion: 'Rename it' };
const security: AiSuggestion = { filePath: 'src/b.ts', lineNumber: 5, agentType: 'SECURITY', priority: 'HIGH', issue: 'SQL injection', suggestion: 'Bind it', confidence: 'POSSIBLE' };
const alice = { id: '1', login: 'alice', type: 'User' };
const mallory = { id: '2', login: 'mallory', type: 'User' };
const botUser = { id: BOT, login: 'pull-pilot[bot]', type: 'Bot' };

function thread(commentId: string, extra: Partial<ReviewThread> = {}, replies: Array<{ id: string; author: any; body: string }> = [],
  reactions: Array<{ content: string; user: any }> = []): ReviewThread {
  return { isResolved: false, isOutdated: false, resolvedBy: null, commentsComplete: true, ...extra,
    comments: [{ databaseId: commentId, author: botUser, body: 'finding', reactions, reactionsComplete: true },
      ...replies.map(r => ({ databaseId: r.id, author: r.author, body: r.body, reactions: [], reactionsComplete: true }))] };
}

function github(overrides: Partial<PrFeedbackGitHub> = {}, threads: ReviewThread[] = []): PrFeedbackGitHub {
  return {
    getPullRequest: vi.fn(async () => ({ state: 'open', merged: false, headSha: 'head2' })),
    listReviewThreads: vi.fn(async () => ({ threads, complete: true })),
    listIssueCommentReactions: vi.fn(async () => ({ reactions: [{ content: '+1', user: alice }, { content: '-1', user: botUser }], complete: true })),
    compare: vi.fn(async () => ({ status: 'ahead', files: [{ filename: 'src/a.ts', status: 'modified', patch: '@@ -10,1 +10,1 @@\n-x\n+y' }] })),
    hasWriteAccess: vi.fn(async (_o, _r, who) => who.id === alice.id),
    ...overrides,
  };
}

function plan(results: any = { suggestions: [style], pleaseCheckSuggestions: [security], config: {} }) {
  return { id: 'plan', analysisJobId: 'job', headSha: 'head1', prNumber: 7, expectedAuthorId: BOT,
    analysisJob: { id: 'job', results },
    deliveries: [
      { id: 'd-inline', kind: 'INLINE', findingKey: findingIdentity(style), githubCommentId: '100', path: 'src/a.ts', line: 10 },
      { id: 'd-check', kind: 'INLINE', findingKey: findingIdentity(security), githubCommentId: '200', path: 'src/b.ts', line: 5 },
      { id: 'd-summary', kind: 'SUMMARY', findingKey: null, githubCommentId: '300', path: null, line: null },
    ] };
}

beforeEach(() => {
  vi.clearAllMocks();
  store.length = 0;
  db.repository.findFirst.mockResolvedValue({ id: 'repo', fullName: 'acme/app', isActive: true });
  db.reviewDeliveryPlan.findMany.mockResolvedValue([plan()]);
  db.findingOccurrence.findMany.mockResolvedValue([{ id: 'occ-style', analysisJobId: 'job', findingKey: findingIdentity(style) }]);
});

const threads = () => [
  thread('100', { isResolved: true, resolvedBy: alice }, [
    { id: '101', author: alice, body: 'Fixed, thanks' },
    { id: '102', author: mallory, body: 'not a bug' },
    { id: '103', author: botUser, body: 'Thanks for the reply' },
    { id: '104', author: alice, body: '@pullpilot is this a false positive?' },
  ], [{ content: 'THUMBS_UP', user: alice }, { content: 'THUMBS_DOWN', user: mallory }, { content: 'THUMBS_DOWN', user: botUser }]),
  thread('200', {}, [{ id: '201', author: alice, body: "won't fix" }], [{ content: 'THUMBS_DOWN', user: alice }]),
];

describe('PR feedback sync', () => {
  it('records reactions, replies, resolution and the addressed rate from permitted people only', async () => {
    const gh = github({}, threads());
    expect(await syncPullRequestFeedback('repo', 7, gh)).toMatchObject({ status: 'synced', open: true });
    const byKey = (d: string, k: string) => store.find(r => r.deliveryId === d && r.signalKey === k);
    const key = actorKey('repo', '1');
    expect(byKey('d-inline', `reaction:${key}:THUMBS_UP`)).toMatchObject({ value: 'THUMBS_UP', polarity: 'POSITIVE',
      occurrenceId: 'occ-style', category: 'STYLE', severity: 'LOW', source: 'LLM', commentKind: 'INLINE', prNumber: 7 });
    expect(byKey('d-inline', 'reply:101')).toMatchObject({ value: 'ACCEPTED' });
    expect(byKey('d-inline', 'thread')).toMatchObject({ value: 'RESOLVED' });
    expect(byKey('d-inline', 'addressed')).toMatchObject({ value: 'ADDRESSED', evaluatedSha: 'head2' });
    expect(byKey('d-check', 'reply:201')).toMatchObject({ value: 'REJECTED', commentKind: 'PLEASE_CHECK', category: 'SECURITY', occurrenceId: null });
    expect(byKey('d-check', 'addressed')).toMatchObject({ value: 'NOT_ADDRESSED' });
    expect(byKey('d-summary', `reaction:${key}:THUMBS_UP`)).toMatchObject({ commentKind: 'SUMMARY', category: null });
    // Mallory lacks write access, the bot is ignored, and the @pullpilot reply belongs to the chat feature.
    expect(store.some(r => r.actorKey === actorKey('repo', '2'))).toBe(false);
    expect(store.some(r => r.actorKey === actorKey('repo', BOT))).toBe(false);
    expect(byKey('d-inline', 'reply:102')).toBeUndefined();
    expect(byKey('d-inline', 'reply:104')).toBeUndefined();
    expect(gh.hasWriteAccess).not.toHaveBeenCalledWith('acme', 'app', botUser);
    // No reply text and no GitHub login is stored.
    expect(JSON.stringify(store)).not.toMatch(/Fixed, thanks|won't fix|alice|mallory/);
  });

  it('is idempotent: a repeated poll or re-delivered webhook writes nothing new', async () => {
    await syncPullRequestFeedback('repo', 7, github({}, threads()));
    const first = JSON.stringify(store.map(({ observedAt: _o, ...r }) => r));
    db.prFeedbackSignal.upsert.mockClear();
    expect(await syncPullRequestFeedback('repo', 7, github({}, threads()))).toMatchObject({ written: 0, removed: 0 });
    expect(db.prFeedbackSignal.upsert).not.toHaveBeenCalled();
    expect(JSON.stringify(store.map(({ observedAt: _o, ...r }) => r))).toBe(first);
  });

  it('removes a withdrawn reaction and records an unresolved thread', async () => {
    await syncPullRequestFeedback('repo', 7, github({}, threads()));
    const next = threads();
    next[0] = { ...next[0], isResolved: false, resolvedBy: null };
    next[0].comments[0].reactions = [];
    const result = await syncPullRequestFeedback('repo', 7, github({}, next));
    expect(result).toMatchObject({ removed: 1 });
    expect(store.find(r => r.deliveryId === 'd-inline' && r.signalType === 'REACTION')).toBeUndefined();
    expect(store.find(r => r.deliveryId === 'd-inline' && r.signalKey === 'thread')).toMatchObject({ value: 'UNRESOLVED' });
  });

  it('never deletes on an incomplete listing', async () => {
    await syncPullRequestFeedback('repo', 7, github({}, threads()));
    const next = threads();
    next[0].comments[0].reactions = [];
    next[0].comments[0].reactionsComplete = false;
    expect(await syncPullRequestFeedback('repo', 7, github({}, next))).toMatchObject({ removed: 0 });
    expect(store.some(r => r.deliveryId === 'd-inline' && r.signalType === 'REACTION')).toBe(true);
  });

  it('does not invent an UNRESOLVED row for a thread that was never resolved', async () => {
    await syncPullRequestFeedback('repo', 7, github({}, threads()));
    expect(store.find(r => r.deliveryId === 'd-check' && r.signalKey === 'thread')).toBeUndefined();
  });

  it('skips the addressed rate until a later commit exists', async () => {
    const gh = github({ getPullRequest: vi.fn(async () => ({ state: 'open', merged: false, headSha: 'head1' })) }, threads());
    await syncPullRequestFeedback('repo', 7, gh);
    expect(gh.compare).not.toHaveBeenCalled();
    expect(store.some(r => r.signalType === 'ADDRESSED')).toBe(false);
  });

  it('forgets this PR when the newest reviewed .aipr.yml opts out', async () => {
    db.reviewDeliveryPlan.findMany.mockResolvedValue([plan({ suggestions: [style], config: { pr_feedback: false } })]);
    const gh = github({}, threads());
    expect(await syncPullRequestFeedback('repo', 7, gh)).toEqual({ status: 'skipped', reason: 'repository-opted-out' });
    expect(db.prFeedbackSignal.deleteMany).toHaveBeenCalledWith({ where: { repositoryId: 'repo', prNumber: 7 } });
    expect(gh.getPullRequest).not.toHaveBeenCalled();
  });

  it('stops for inactive repositories and PRs without posted comments', async () => {
    db.repository.findFirst.mockResolvedValueOnce(null);
    expect(await syncPullRequestFeedback('repo', 7, github())).toMatchObject({ reason: 'repository-unavailable' });
    db.reviewDeliveryPlan.findMany.mockResolvedValueOnce([]);
    expect(await syncPullRequestFeedback('repo', 7, github())).toMatchObject({ reason: 'no-posted-comments' });
  });

  it('bounds the permission lookups and does not delete when the cap is hit', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ content: '+1', user: { id: String(1000 + i), login: `u${i}`, type: 'User' } }));
    const gh = github({ hasWriteAccess: vi.fn(async () => true) }, [thread('100', {}, [], many)]);
    await syncPullRequestFeedback('repo', 7, gh);
    expect(gh.hasWriteAccess).toHaveBeenCalledTimes(25);
  });

  it('lets a GitHub rate limit escape so the scheduler can wait', async () => {
    const limited = Object.assign(new Error('limited'), { retryAt: Date.now() + 60_000 });
    await expect(syncPullRequestFeedback('repo', 7, github({ getPullRequest: vi.fn(async () => { throw limited; }) }))).rejects.toBe(limited);
  });
});

describe('desired signal building', () => {
  const d: DeliveryContext = { deliveryId: 'd', analysisJobId: 'j', repositoryId: 'r', prNumber: 1, kind: 'INLINE', githubCommentId: '5',
    path: 'a.ts', line: 3, reviewedHeadSha: 'h1', postingAuthorId: BOT, findingKey: 'k', occurrenceId: null, finding: style };
  const snap = (over: Partial<GitHubSnapshot> = {}): GitHubSnapshot => ({ pull: { state: 'open', merged: false, headSha: 'h2' },
    threads: [], threadsComplete: true, summaryReactions: new Map(), compares: new Map(), allowed: new Set(['1']), actorsCapped: false, ...over });

  it('ignores a resolution by someone without access', () => {
    const { desired } = buildDesiredSignals([d], snap({ threads: [thread('5', { isResolved: true, resolvedBy: mallory })] }));
    expect(desired.find(s => s.signalType === 'THREAD')).toBeUndefined();
  });
  it('does not treat a missing thread as authoritative', () => {
    expect(buildDesiredSignals([d], snap()).authoritative.size).toBe(0);
  });
  it('uses GitHub outdated flag only when the compare is unusable', () => {
    const { desired } = buildDesiredSignals([d], snap({ threads: [thread('5', { isOutdated: true })],
      compares: new Map([['h1', { status: 'diverged', files: [] }]]) }));
    expect(desired.find(s => s.signalType === 'ADDRESSED')?.value).toBe('OUTDATED');
  });
});
