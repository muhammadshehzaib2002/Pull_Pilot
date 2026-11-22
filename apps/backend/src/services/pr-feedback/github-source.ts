/**
 * Bounded, read-only GitHub access for PR feedback learning.
 *
 * Kept apart from GitHubService so the comment-posting code is untouched. One
 * GraphQL query (paged, at most MAX_THREAD_PAGES) returns every review thread
 * with its resolution, comments and reactions; summary reactions, the compare
 * for the addressed rate and the permission lookups are single REST calls.
 */
import type { Octokit } from '@octokit/rest';
import { githubRateLimitRetryAt, GitHubRateLimitError } from '../review-backoff';
import type { CompareResult } from './addressed';

export interface GitHubActor { id: string; login: string; type: string }
export interface ReactionRecord { content: string; user: GitHubActor | null }
export interface ThreadComment { databaseId: string; author: GitHubActor | null; body: string; reactions: ReactionRecord[]; reactionsComplete: boolean }
export interface ReviewThread { isResolved: boolean; isOutdated: boolean; resolvedBy: GitHubActor | null; comments: ThreadComment[]; commentsComplete: boolean }
export interface PullState { state: string; merged: boolean; headSha: string }

export interface PrFeedbackGitHub {
  getPullRequest(owner: string, repo: string, number: number): Promise<PullState>;
  listReviewThreads(owner: string, repo: string, number: number): Promise<{ threads: ReviewThread[]; complete: boolean }>;
  listIssueCommentReactions(owner: string, repo: string, commentId: string): Promise<{ reactions: ReactionRecord[]; complete: boolean }>;
  compare(owner: string, repo: string, base: string, head: string): Promise<CompareResult>;
  /** True only for a person GitHub reports with write or admin access to the repository. */
  hasWriteAccess(owner: string, repo: string, actor: GitHubActor): Promise<boolean>;
}

export const MAX_THREAD_PAGES = 4;
const THREADS_PER_PAGE = 50, COMMENTS_PER_THREAD = 30, REACTIONS_PER_COMMENT = 25;
const REQUEST = { timeout: 10_000 };

/** A GitHub read failed for a reason other than throttling; the sync is retried later. */
export class PrFeedbackSourceError extends Error {
  constructor(public readonly stage: string) { super(`GitHub feedback read failed: ${stage}`); this.name = 'PrFeedbackSourceError'; }
}

function rethrow(stage: string, error: unknown): never {
  const retryAt = githubRateLimitRetryAt(error);
  if (retryAt !== undefined) throw new GitHubRateLimitError(retryAt);
  throw new PrFeedbackSourceError(stage);
}

const THREADS_QUERY = `query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){ pullRequest(number:$number){
    reviewThreads(first:${THREADS_PER_PAGE},after:$after){ pageInfo{hasNextPage endCursor}
      nodes{ isResolved isOutdated resolvedBy{login databaseId}
        comments(first:${COMMENTS_PER_THREAD}){ pageInfo{hasNextPage}
          nodes{ databaseId body
            author{ __typename login ... on User{databaseId} ... on Bot{databaseId} }
            reactions(first:${REACTIONS_PER_COMMENT}){ pageInfo{hasNextPage} nodes{ content user{login databaseId} } } } } } } } } }`;

type GqlActor = { __typename?: string; login?: string; databaseId?: number | null } | null;
const actor = (raw: GqlActor, type = raw?.__typename ?? 'User'): GitHubActor | null =>
  raw && typeof raw.databaseId === 'number' && raw.login ? { id: String(raw.databaseId), login: raw.login, type } : null;

export function githubFeedbackSource(octokit: Octokit): PrFeedbackGitHub {
  return {
    async getPullRequest(owner, repo, number) {
      try {
        const { data } = await octokit.pulls.get({ owner, repo, pull_number: number, request: REQUEST });
        return { state: data.state, merged: Boolean(data.merged), headSha: data.head.sha };
      } catch (error) { rethrow('pull-request', error); }
    },

    async listReviewThreads(owner, repo, number) {
      const threads: ReviewThread[] = [];
      let after: string | null = null;
      for (let page = 0; page < MAX_THREAD_PAGES; page++) {
        let result: any;
        try { result = await octokit.graphql(THREADS_QUERY, { owner, repo, number, after, request: REQUEST }); }
        catch (error) { rethrow('review-threads', error); }
        const connection = result?.repository?.pullRequest?.reviewThreads;
        if (!connection) throw new PrFeedbackSourceError('review-threads-shape');
        for (const node of connection.nodes ?? []) {
          threads.push({
            isResolved: node.isResolved === true, isOutdated: node.isOutdated === true,
            resolvedBy: actor(node.resolvedBy, 'User'),
            commentsComplete: node.comments?.pageInfo?.hasNextPage !== true,
            comments: (node.comments?.nodes ?? []).filter((c: any) => typeof c?.databaseId === 'number').map((c: any) => ({
              databaseId: String(c.databaseId), author: actor(c.author), body: typeof c.body === 'string' ? c.body : '',
              reactionsComplete: c.reactions?.pageInfo?.hasNextPage !== true,
              reactions: (c.reactions?.nodes ?? []).map((r: any) => ({ content: String(r?.content ?? ''), user: actor(r?.user, 'User') })),
            })),
          });
        }
        if (!connection.pageInfo?.hasNextPage) return { threads, complete: true };
        after = connection.pageInfo.endCursor ?? null;
        if (!after) break;
      }
      return { threads, complete: false };
    },

    async listIssueCommentReactions(owner, repo, commentId) {
      try {
        const { data } = await octokit.reactions.listForIssueComment({ owner, repo, comment_id: Number(commentId), per_page: 100, request: REQUEST });
        return { complete: data.length < 100, reactions: data.map(r => ({ content: r.content,
          user: r.user?.id && r.user.login ? { id: String(r.user.id), login: r.user.login, type: r.user.type ?? 'User' } : null })) };
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404) return { reactions: [], complete: false };
        rethrow('summary-reactions', error);
      }
    },

    async compare(owner, repo, base, head) {
      try {
        const { data } = await octokit.repos.compareCommits({ owner, repo, base, head, request: REQUEST });
        return { status: data.status, files: (data.files ?? []).map(f => ({ filename: f.filename, previous_filename: f.previous_filename,
          status: f.status, patch: f.patch, changes: f.changes })) };
      } catch (error) {
        const status = (error as { status?: number })?.status;
        // A force-push can make the reviewed commit unreachable; that is "unknown", not a failure.
        if (status === 404 || status === 422) return { status: 'unavailable', files: [] };
        rethrow('compare', error);
      }
    },

    async hasWriteAccess(owner, repo, who) {
      try {
        const { data } = await octokit.repos.getCollaboratorPermissionLevel({ owner, repo, username: who.login, request: REQUEST });
        // A renamed or recycled login must not inherit someone else's access.
        return String(data.user?.id) === who.id && ['write', 'admin'].includes(data.permission);
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 404) return false;
        rethrow('permission', error);
      }
    },
  };
}
