import { describe, expect, it, vi } from 'vitest';
import { githubFeedbackSource, MAX_THREAD_PAGES, PrFeedbackSourceError } from './github-source';
import { GitHubRateLimitError } from '../review-backoff';

const page = (hasNextPage: boolean, nodes: any[] = []) => ({ repository: { pullRequest: { reviewThreads: {
  pageInfo: { hasNextPage, endCursor: hasNextPage ? 'c' : null }, nodes } } } });
const node = { isResolved: true, isOutdated: false, resolvedBy: { login: 'alice', databaseId: 1 },
  comments: { pageInfo: { hasNextPage: false }, nodes: [
    { databaseId: 100, body: 'finding', author: { __typename: 'Bot', login: 'pp', databaseId: 9 },
      reactions: { pageInfo: { hasNextPage: true }, nodes: [{ content: 'THUMBS_UP', user: { login: 'alice', databaseId: 1 } }, { content: 'EYES', user: null }] } },
    { databaseId: 101, body: 'fixed', author: { __typename: 'User', login: 'alice', databaseId: 1 }, reactions: { pageInfo: { hasNextPage: false }, nodes: [] } },
  ] } };

describe('GitHub feedback source', () => {
  it('maps review threads, actors and completeness flags', async () => {
    const octokit: any = { graphql: vi.fn(async () => page(false, [node])) };
    const { threads, complete } = await githubFeedbackSource(octokit).listReviewThreads('o', 'r', 7);
    expect(complete).toBe(true);
    expect(threads[0]).toMatchObject({ isResolved: true, resolvedBy: { id: '1', login: 'alice', type: 'User' }, commentsComplete: true });
    expect(threads[0].comments[0]).toMatchObject({ databaseId: '100', author: { id: '9', type: 'Bot' }, reactionsComplete: false });
    expect(threads[0].comments[0].reactions).toEqual([{ content: 'THUMBS_UP', user: { id: '1', login: 'alice', type: 'User' } }, { content: 'EYES', user: null }]);
  });
  it('stops after a bounded number of pages and reports the listing as incomplete', async () => {
    const octokit: any = { graphql: vi.fn(async () => page(true, [node])) };
    const result = await githubFeedbackSource(octokit).listReviewThreads('o', 'r', 7);
    expect(octokit.graphql).toHaveBeenCalledTimes(MAX_THREAD_PAGES);
    expect(result.complete).toBe(false);
  });
  it('turns throttling into a rate-limit error and other failures into a source error', async () => {
    const limited: any = { graphql: vi.fn(async () => { throw { status: 403, response: { status: 403, headers: { 'x-ratelimit-remaining': '0' } } }; }) };
    await expect(githubFeedbackSource(limited).listReviewThreads('o', 'r', 7)).rejects.toBeInstanceOf(GitHubRateLimitError);
    const broken: any = { graphql: vi.fn(async () => ({})) };
    await expect(githubFeedbackSource(broken).listReviewThreads('o', 'r', 7)).rejects.toBeInstanceOf(PrFeedbackSourceError);
  });
  it('requires write access for the exact GitHub user id', async () => {
    const octokit: any = { repos: { getCollaboratorPermissionLevel: vi.fn()
      .mockResolvedValueOnce({ data: { permission: 'write', user: { id: 1 } } })
      .mockResolvedValueOnce({ data: { permission: 'read', user: { id: 1 } } })
      .mockResolvedValueOnce({ data: { permission: 'admin', user: { id: 2 } } })
      .mockRejectedValueOnce({ status: 404 }) } };
    const source = githubFeedbackSource(octokit);
    const who = { id: '1', login: 'alice', type: 'User' };
    expect(await source.hasWriteAccess('o', 'r', who)).toBe(true);
    expect(await source.hasWriteAccess('o', 'r', who)).toBe(false);
    expect(await source.hasWriteAccess('o', 'r', who)).toBe(false);
    expect(await source.hasWriteAccess('o', 'r', who)).toBe(false);
  });
  it('fails a permission lookup it cannot complete instead of guessing', async () => {
    const octokit: any = { repos: { getCollaboratorPermissionLevel: vi.fn().mockRejectedValue({ status: 500 }) } };
    await expect(githubFeedbackSource(octokit).hasWriteAccess('o', 'r', { id: '1', login: 'a', type: 'User' })).rejects.toBeInstanceOf(PrFeedbackSourceError);
  });
  it('treats an unreachable reviewed commit as an unusable compare', async () => {
    const octokit: any = { repos: { compareCommits: vi.fn()
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ data: { status: 'ahead', files: [{ filename: 'a.ts', status: 'modified', patch: '@@', changes: 1 }] } }) } };
    const source = githubFeedbackSource(octokit);
    expect(await source.compare('o', 'r', 'a', 'b')).toEqual({ status: 'unavailable', files: [] });
    expect(await source.compare('o', 'r', 'a', 'b')).toEqual({ status: 'ahead', files: [{ filename: 'a.ts', previous_filename: undefined, status: 'modified', patch: '@@', changes: 1 }] });
  });
  it('maps summary reactions and the PR state', async () => {
    const octokit: any = {
      reactions: { listForIssueComment: vi.fn(async () => ({ data: [{ content: '+1', user: { id: 1, login: 'alice', type: 'User' } }, { content: '-1', user: null }] })) },
      pulls: { get: vi.fn(async () => ({ data: { state: 'closed', merged: true, head: { sha: 'h' } } })) },
    };
    const source = githubFeedbackSource(octokit);
    expect(await source.listIssueCommentReactions('o', 'r', '300')).toEqual({ complete: true,
      reactions: [{ content: '+1', user: { id: '1', login: 'alice', type: 'User' } }, { content: '-1', user: null }] });
    expect(octokit.reactions.listForIssueComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 300, per_page: 100 }));
    expect(await source.getPullRequest('o', 'r', 7)).toEqual({ state: 'closed', merged: true, headSha: 'h' });
  });
});
