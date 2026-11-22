import { Octokit } from '@octokit/rest';
import { RepositoryAccessError } from '../errors/repository-access.error';
import { PermanentJobError } from '../errors/permanent-job.error';
import { githubRateLimitRetryAt, GitHubRateLimitError } from './review-backoff';

/** Outcome of a comment post. Comment posting never throws; it reports. */
export interface CommentPostResult {
  ok: boolean;
  error?: string;
  id?: string;
  url?: string;
  status?: number;
  failure?: 'REJECTED' | 'RETRYABLE' | 'UNKNOWN';
  retryAt?: number;
}

export interface DeliveredGitHubComment {
  id: string;
  body: string;
  authorId: string;
  url: string;
  path?: string;
  originalCommitId?: string;
}

/** A PR conversation or review comment, as GitHub currently reports it (used by PR chat). */
export interface PrChatComment {
  id: string;
  body: string;
  authorId: string;
  authorLogin: string;
  authorType: string;
  /** Set when a GitHub App, rather than a person, created the comment. */
  viaApp: boolean;
  createdAt: string;
  /** PR number the comment belongs to, parsed from GitHub's own URL. */
  pullNumber: number | null;
  inReplyToId?: string;
  path?: string;
  line?: number | null;
  originalLine?: number | null;
  diffHunk?: string;
}

function prChatComment(c: any, kind: 'ISSUE' | 'REVIEW'): PrChatComment {
  const url: string = kind === 'ISSUE' ? c.issue_url ?? '' : c.pull_request_url ?? '';
  const match = /\/(?:issues|pulls)\/(\d+)$/.exec(url);
  return {
    id: String(c.id), body: typeof c.body === 'string' ? c.body : '',
    authorId: String(c.user?.id ?? ''), authorLogin: String(c.user?.login ?? ''), authorType: String(c.user?.type ?? ''),
    viaApp: Boolean(c.performed_via_github_app), createdAt: String(c.created_at ?? ''),
    pullNumber: match ? Number(match[1]) : null,
    ...(kind === 'REVIEW' ? {
      inReplyToId: c.in_reply_to_id ? String(c.in_reply_to_id) : undefined, path: c.path, line: c.line ?? null,
      originalLine: c.original_line ?? null, diffHunk: typeof c.diff_hunk === 'string' ? c.diff_hunk : undefined,
    } : {}),
  };
}

/** HTTP errors without a definite rejection must never trigger a second POST. */
export function classifyCommentError(error: unknown): CommentPostResult {
  const err = error as { status?: number; response?: { status?: number; headers?: Record<string, string>; data?: { message?: string } }; message?: string };
  const status = err.status ?? err.response?.status;
  const retryAt = githubRateLimitRetryAt(error);
  if (retryAt !== undefined) {
    return { ok: false, status, failure: 'RETRYABLE', error: 'github-rate-limited', retryAt };
  }
  if (status && [400, 401, 403, 404, 410, 422].includes(status)) {
    return { ok: false, status, failure: 'REJECTED', error: status === 422 ? 'github-validation-rejected' : `github-rejected-${status}` };
  }
  return { ok: false, status, failure: 'UNKNOWN', error: 'github-delivery-unconfirmed' };
}

/** One file from a repository tree listing. */
export interface RepoTreeEntry {
  path: string;
  /** Git blob SHA. Content-addressed, so this is the cache key. */
  blobSha: string;
  size: number;
  mode: string;
}

export interface RepoTreeResult {
  files: RepoTreeEntry[];
  /** True when GitHub cut the listing short; the map is then incomplete. */
  truncated: boolean;
}

export class GitHubService {
  private octokit: Octokit;

  constructor(githubToken: string, private readonly postingActor?: (signal?: AbortSignal) => Promise<string>) {
    this.octokit = new Octokit({ auth: githubToken });
  }

  async getPostingAuthorId(signal?: AbortSignal): Promise<string> {
    if (this.postingActor) return this.postingActor(signal);
    const { data } = await this.octokit.users.getAuthenticated({ request: { signal, timeout: 10_000 } });
    if (!data.id) throw new Error('GitHub posting identity unavailable');
    return String(data.id);
  }

  /** Positive matches survive a failed/capped listing; absence never permits a resend. */
  async listDeliveryComments(owner: string, repo: string, number: number, kind: 'INLINE' | 'SUMMARY', signal?: AbortSignal): Promise<{ comments: DeliveredGitHubComment[]; complete: boolean }> {
    const comments: DeliveredGitHubComment[] = [];
    const deadline = Date.now() + 30_000;
    for (let page = 1; page <= 20 && Date.now() < deadline && !signal?.aborted; page++) {
      try {
        const params = { owner, repo, per_page: 100, page, headers: { accept: 'application/vnd.github.raw+json' }, request: { signal, timeout: Math.min(10_000, deadline - Date.now()) } };
        const response = kind === 'INLINE'
          ? await this.octokit.pulls.listReviewComments({ ...params, pull_number: number })
          : await this.octokit.issues.listComments({ ...params, issue_number: number });
        for (const c of response.data) {
          const inline = c as { path?: string; original_commit_id?: string };
          comments.push({ id: String(c.id), body: c.body ?? '', authorId: String(c.user?.id ?? ''), url: c.html_url,
            path: inline.path, originalCommitId: inline.original_commit_id });
        }
        if (response.data.length < 100) return { comments, complete: true };
      } catch { return { comments, complete: false }; }
    }
    return { comments, complete: false };
  }

  /**
   * Fetches the combined code diff between two commits or base/head of a PR.
   */
  async fetchDiff(owner: string, repo: string, base: string, head: string): Promise<string> {
    try {
      console.log(`📦 Fetching Diff: ${owner}/${repo} (Comparing ${base} -> ${head})`);

      const { data } = await this.octokit.repos.compareCommits({
        owner,
        repo,
        base,
        head,
        headers: {
          accept: 'application/vnd.github.v3.diff',
        },
      });

      return data as unknown as string;
    } catch (error) {
      const retryAt = githubRateLimitRetryAt(error);
      if (retryAt !== undefined) throw new GitHubRateLimitError(retryAt);
      const err = error as { status?: number; message?: string; response?: { status?: number; data?: {
        message?: string; errors?: { field?: string; code?: string }[];
      } } } | null;
      const status = err?.status ?? err?.response?.status;
      const data = err?.response?.data;
      const tooLarge = Array.isArray(data?.errors) && data.errors.some(item => item?.field === 'diff' && item.code === 'too_large');
      const sizeMessage = /\bdiff\b[\s\S]*(?:too (?:large|big)|exceed(?:s|ed)? (?:the )?max(?:imum)?)/i.test(data?.message ?? err?.message ?? '');
      if (status === 413 || ((status === 406 || status === 422) && (tooLarge || sizeMessage))) {
        throw new PermanentJobError('diff-too-large',
          'GitHub could not return the diff because this change is too large. Split your PR into smaller pull requests and try again.');
      }
      console.error('🔴 GitHub Diff Fetch Failure:', error);
      throw new Error('Failed to extract diff from GitHub API');
    }
  }

  /**
   * Places persistent constructive criticism directly onto specific lines within a PR.
   */
  /**
   * Posts an inline review comment.
   *
   * A single comment can be rejected for reasons outside our control (GitHub
   * returns 422 when the line is not part of the diff, when the file was
   * renamed, or when the head SHA is stale). Failing the whole review for one
   * bad comment would be worse than skipping it, so this never throws — but it
   * reports the outcome so the caller can surface partial failures instead of
   * silently claiming success.
   */
  async createReviewComment(
    owner: string,
    repo: string,
    pullNumber: number,
    commitId: string,
    path: string,
    line: number,
    body: string,
    signal?: AbortSignal,
  ): Promise<CommentPostResult> {
    try {
      const { data } = await this.octokit.pulls.createReviewComment({
        owner,
        repo,
        pull_number: pullNumber,
        commit_id: commitId,
        path,
        line,
        body,
        side: 'RIGHT',
        ...(signal ? { request: { signal, timeout: 10_000 } } : {}),
      });
      console.log(`💬 Posted comment successfully to line ${line} of ${path}`);
      return { ok: true, id: String(data.id), url: data.html_url };
    } catch (err) {
      return classifyCommentError(err);
    }
  }

  /**
   * Registers a webhook on the repo pointing back at our ingestion endpoint.
   * Returns the GitHub-assigned hook id (as a string) so we can later delete it.
   */
  async createWebhook(
    owner: string,
    repo: string,
    webhookUrl: string,
    secret: string | undefined,
  ): Promise<string> {
    const { data } = await this.octokit.repos.createWebhook({
      owner,
      repo,
      events: ['pull_request', 'push'],
      active: true,
      config: {
        url: webhookUrl,
        content_type: 'json',
        ...(secret ? { secret } : {}),
        insecure_ssl: '0',
      },
    });
    return String(data.id);
  }

  async deleteWebhook(owner: string, repo: string, hookId: number) {
    await this.octokit.repos.deleteWebhook({ owner, repo, hook_id: hookId });
  }

  /**
   * Looks up basic repo metadata (used to capture the numeric github repo id at registration time).
   */
  async getRepo(owner: string, repo: string) {
    const { data } = await this.octokit.repos.get({ owner, repo });
    return data;
  }

  /** Server access is transport authority, never proof of the user's access. */
  async getRepoForUser(
    owner: string,
    repo: string,
    githubId: string,
    options: { expectedRepoId?: string; requireMembership?: boolean; requireWrite?: boolean; signal?: AbortSignal } = {},
  ) {
    if (!/^[1-9]\d*$/.test(githubId) || !Number.isSafeInteger(Number(githubId))) {
      throw new RepositoryAccessError();
    }
    const request = { timeout: 10_000, signal: options.signal };
    try {
      const { data: repository } = await this.octokit.repos.get({ owner, repo, request });
      if (!repository.id || (options.expectedRepoId && String(repository.id) !== options.expectedRepoId)) {
        throw new RepositoryAccessError();
      }
      if (typeof repository.private !== 'boolean') throw new RepositoryAccessError();
      // Saved private reports may contain code that predates a visibility change.
      if (repository.private === false && !options.requireMembership && !options.requireWrite) return repository;
      const { data: user } = await this.octokit.users.getById({ account_id: Number(githubId), request });
      if (String(user.id) !== githubId || !user.login) throw new RepositoryAccessError();
      const { data: access } = await this.octokit.repos.getCollaboratorPermissionLevel({
        owner, repo, username: user.login, request,
      });
      // permission is GitHub's effective base role, including team/org grants.
      // repository.permissions describes the SERVER credential and is ignored.
      const allowed = options.requireWrite ? ['write', 'admin'] : ['read', 'write', 'admin'];
      if (String(access.user?.id) !== githubId || !allowed.includes(access.permission)) {
        throw new RepositoryAccessError();
      }
      return repository;
    } catch (error) {
      if (error instanceof RepositoryAccessError) throw error;
      const retryAt = githubRateLimitRetryAt(error);
      if (retryAt !== undefined) throw new RepositoryAccessError(503, retryAt);
      const upstream = error as { status?: number; response?: { status?: number } };
      const status = upstream?.status ?? upstream?.response?.status;
      // 401/403 can describe the App token or its scopes, not the user's role.
      // Only a missing repository or an explicit permission result proves loss
      // of access; unavailable verification must not disconnect valid owners.
      throw new RepositoryAccessError(status === 404 ? 403 : 503);
    }
  }

  /**
   * Resolves the head SHA for a pull request — used by the manual-trigger flow,
   * which doesn't have a webhook payload to read from.
   */
  async getPullRequest(owner: string, repo: string, pullNumber: number, signal?: AbortSignal) {
    const { data } = await this.octokit.pulls.get({ owner, repo, pull_number: pullNumber,
      ...(signal ? { request: { signal, timeout: 10_000 } } : {}) });
    return data;
  }

  async getDeploymentPreview(owner: string, repo: string, deploymentId: number) {
    const [{ data: deployment }, { data: statuses }] = await Promise.all([
      this.octokit.repos.getDeployment({ owner, repo, deployment_id: deploymentId }),
      this.octokit.repos.listDeploymentStatuses({ owner, repo, deployment_id: deploymentId, per_page: 1 }),
    ]);
    const status = statuses[0];
    return { sha: deployment.sha, environment: deployment.environment, state: status?.state,
      url: status?.environment_url, publisher: status?.creator?.login };
  }

  async dispatchBehavioralWorkflow(owner: string, repo: string, ref: string, runId: string, dispatchToken: string) {
    await this.octokit.actions.createWorkflowDispatch({ owner, repo,
      workflow_id: 'aipr-behavioral.yml', ref,
      inputs: { run_id: runId, dispatch_token: dispatchToken } });
  }

  /**
   * Head commit SHA of the default branch — used by the repo poller to detect
   * pushes on webhook-less repos.
   */
  async getLatestCommitSha(
    owner: string,
    repo: string,
    branch?: string,
  ): Promise<string | undefined> {
    const { data } = await this.octokit.repos.listCommits({
      owner,
      repo,
      ...(branch ? { sha: branch } : {}),
      per_page: 1,
    });
    return data[0]?.sha;
  }

  /**
   * Resolves the latest commit and its parent on a given branch (or repo default branch).
   * Automatically falls back between 'main' and 'master' if needed.
   */
  async getLatestCommitWithParent(
    owner: string,
    repo: string,
    branchOrSha?: string
  ): Promise<{ headSha: string; baseSha: string; branch: string }> {
    let targetBranch = branchOrSha?.trim();
    let defaultBranch = 'main';

    try {
      const repoData = await this.getRepo(owner, repo);
      defaultBranch = repoData.default_branch || 'main';
    } catch {
      // fallback
    }

    if (!targetBranch) {
      targetBranch = defaultBranch;
    }

    const tryFetch = async (branchRef: string) => {
      const { data } = await this.octokit.repos.listCommits({
        owner,
        repo,
        sha: branchRef,
        per_page: 1,
      });
      if (data && data[0]) {
        return {
          headSha: data[0].sha,
          baseSha: data[0].parents && data[0].parents[0] ? data[0].parents[0].sha : `${data[0].sha}~1`,
          branch: branchRef,
        };
      }
      return null;
    };

    try {
      const result = await tryFetch(targetBranch);
      if (result) return result;
    } catch (err: any) {
      // If 404 and target was 'main', retry with defaultBranch or 'master'
      if (targetBranch !== defaultBranch) {
        try {
          const fallbackResult = await tryFetch(defaultBranch);
          if (fallbackResult) return fallbackResult;
        } catch {
          // ignore
        }
      }
      throw err;
    }

    throw new Error(`No commits found for repository ${owner}/${repo}`);
  }

  /**
   * Most recently updated open PRs — used by the repo poller to review fresh
   * commits on the connected user's pull requests.
   */
  async listOpenPullRequests(owner: string, repo: string) {
    const { data } = await this.octokit.pulls.list({
      owner,
      repo,
      state: 'open',
      sort: 'updated',
      direction: 'desc',
      per_page: 10,
    });
    return data;
  }

  /** Find the PR for a branch push, including repos with many open PRs. */
  async findOpenPullRequestForHead(owner: string, repo: string, branch: string, sha: string, repositoryId: number) {
    for (let page = 1; ; page++) {
      const { data } = await this.octokit.pulls.list({
        owner, repo, state: 'open', head: `${owner}:${branch}`,
        sort: 'created', direction: 'asc', per_page: 100, page,
      });
      const match = data.find(pull => pull.head.sha === sha && pull.head.repo?.id === repositoryId);
      if (match) return match;
      if (data.length < 100) return null;
    }
  }

  /**
   * Fetches raw content of a file from a repository at a specific branch/ref.
   * Only a confirmed 404 means missing. Other failures must remain retryable,
   * especially when the caller is loading repository policy.
   */
  async getFileContent(owner: string, repo: string, path: string, ref?: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const response = await this.octokit.repos.getContent({
        owner,
        repo,
        path,
        ...(ref ? { ref } : {}),
        request: { timeout: 10_000, ...(signal ? { signal } : {}) },
      });

      if ('content' in response.data && response.data.encoding === 'base64' && typeof response.data.content === 'string') {
        return Buffer.from(response.data.content, 'base64').toString('utf-8');
      }
    } catch (error) {
      const retryAt = githubRateLimitRetryAt(error);
      if (retryAt !== undefined) throw new GitHubRateLimitError(retryAt);
      const err = error as { status?: number; response?: { status?: number } } | null;
      if (err?.status === 404 || err?.response?.status === 404) {
        return null;
      }
    }
    // Do not expose upstream response bodies or request credentials in worker logs.
    // Successful responses without usable content are also not proof of absence.
    throw new Error('Failed to retrieve file from GitHub API');
  }

  /**
   * Lists every file in the repo at a given commit: one recursive Trees call.
   *
   * This is the inventory step for context-aware reviews. It returns paths and
   * blob SHAs but no file contents, so a whole-repo map costs a single request
   * instead of one per file. Contents are fetched separately via getBlob().
   *
   * GitHub truncates recursive trees for very large repos; when that happens
   * `truncated` is true and the caller must not assume the listing is
   * complete, or context retrieval will quietly miss neighbours.
   */
  async getTree(owner: string, repo: string, sha: string, signal?: AbortSignal): Promise<RepoTreeResult | null> {
    try {
      const { data } = await this.octokit.git.getTree({
        owner,
        repo,
        tree_sha: sha,
        recursive: 'true',
        ...(signal ? { request: { signal, timeout: 10_000 } } : {}),
      });

      const files: RepoTreeEntry[] = [];
      for (const node of data.tree) {
        if (node.type !== 'blob' || !node.sha) continue;
        files.push({
          path: node.path,
          blobSha: node.sha,
          // Only set for symlinks and (for submodules) gitlinks; both are
          // skipped during import resolution rather than parsed as source.
          size: node.size ?? 0,
          mode: node.mode ?? '',
        });
      }

      return { files, truncated: data.truncated === true };
    } catch (err: any) {
      const status = err.status ?? err?.response?.status;
      console.warn(`⚠️ Failed to list tree for ${owner}/${repo}@${sha}:`, err.message);
      // 404 means a bad/missing SHA; surface it as "no inventory" rather than
      // letting context look like an empty repository.
      if (status === 404 || status === 409) return null;
      throw err;
    }
  }

  /**
   * Fetches one file's content by blob SHA.
   *
   * Addressing by SHA (not path) is what makes caching work: the same blob
   * returns the same SHA at every commit it appears in, so an unchanged file is
   * fetched once and then served from the cache.
   */
  async getBlob(owner: string, repo: string, blobSha: string, signal?: AbortSignal, maxBytes?: number): Promise<string | null> {
    try {
      const { data } = await this.octokit.git.getBlob({ owner, repo, file_sha: blobSha,
        ...(signal ? { request: { signal, timeout: 10_000 } } : {}) });

      if (typeof data.content !== 'string') return null;
      if (data.encoding !== 'base64') {
        console.warn(`⚠️ Unexpected blob encoding "${data.encoding}" for ${blobSha}; skipping`);
        return null;
      }
      if (maxBytes !== undefined && ((data.size ?? 0) > maxBytes || data.content.replace(/\s/g, '').length > Math.ceil(maxBytes / 3) * 4)) return null;
      const decoded = Buffer.from(data.content, 'base64');
      if (maxBytes !== undefined && decoded.length > maxBytes) return null;
      return decoded.toString('utf-8');
    } catch (err: any) {
      const status = err.status ?? err?.response?.status;
      if (status === 404) return null;
      console.warn(`⚠️ Failed to retrieve blob ${blobSha} from ${owner}/${repo}:`, err.message);
      return null;
    }
  }

  /** Recent commits reachable from `sha`, newest first, at most `max`; only subjects and bodies. */
  async listCommitMessages(owner: string, repo: string, sha: string, max: number, signal?: AbortSignal): Promise<{ sha: string; subject: string; body: string }[]> {
    const commits: { sha: string; subject: string; body: string }[] = [];
    for (let page = 1; commits.length < max && page <= Math.ceil(max / 100); page++) {
      const { data } = await this.octokit.repos.listCommits({ owner, repo, sha, per_page: 100, page,
        request: { timeout: 10_000, ...(signal ? { signal } : {}) } });
      for (const item of data) {
        const [subject, ...body] = (item.commit.message ?? '').split('\n');
        if ((item.parents?.length ?? 0) <= 1) commits.push({ sha: item.sha, subject, body: body.join('\n').trim() });
      }
      if (data.length < 100) break;
    }
    return commits.slice(0, max);
  }

  /** Paths one commit changed; GitHub caps the list for very large commits. */
  async getCommitFiles(owner: string, repo: string, sha: string, signal?: AbortSignal): Promise<string[]> {
    const { data } = await this.octokit.repos.getCommit({ owner, repo, ref: sha, request: { timeout: 10_000, ...(signal ? { signal } : {}) } });
    return (data.files ?? []).map(file => file.filename);
  }

  /**
   * Posts a top-level issue / PR discussion comment (e.g. for overall review summary or quota notice).
   */
  async createIssueComment(
    owner: string,
    repo: string,
    issueNumber: number,
    body: string,
    signal?: AbortSignal,
  ): Promise<CommentPostResult> {
    try {
      const { data } = await this.octokit.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body,
        ...(signal ? { request: { signal, timeout: 10_000 } } : {}),
      });
      console.log(`💬 Posted issue comment successfully to PR #${issueNumber}`);
      return { ok: true, id: String(data.id), url: data.html_url };
    } catch (err) {
      return classifyCommentError(err);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* PR chat plumbing: read one comment, its thread and a user's role, and   */
  /* reply in place. Reads report a confirmed 404 as null; posts never throw. */
  /* ---------------------------------------------------------------------- */

  async getPrChatComment(owner: string, repo: string, kind: 'ISSUE' | 'REVIEW', commentId: number, signal?: AbortSignal): Promise<PrChatComment | null> {
    const request = { timeout: 10_000, ...(signal ? { signal } : {}) };
    try {
      const { data } = kind === 'ISSUE'
        ? await this.octokit.issues.getComment({ owner, repo, comment_id: commentId, request })
        : await this.octokit.pulls.getReviewComment({ owner, repo, comment_id: commentId, request });
      return prChatComment(data, kind);
    } catch (error) {
      const retryAt = githubRateLimitRetryAt(error);
      if (retryAt !== undefined) throw new GitHubRateLimitError(retryAt);
      const status = (error as { status?: number; response?: { status?: number } })?.status ?? (error as { response?: { status?: number } })?.response?.status;
      if (status === 404) return null;
      throw new Error('Failed to retrieve comment from GitHub API');
    }
  }

  /** The root review comment and its replies, oldest first, at most `max` (newest kept). */
  async listReviewThread(owner: string, repo: string, pullNumber: number, rootId: string, max: number, signal?: AbortSignal): Promise<PrChatComment[]> {
    const thread: PrChatComment[] = [];
    for (let page = 1; page <= 5; page++) {
      const { data } = await this.octokit.pulls.listReviewComments({ owner, repo, pull_number: pullNumber, per_page: 100, page,
        request: { timeout: 10_000, ...(signal ? { signal } : {}) } });
      for (const c of data) {
        if (String(c.id) === rootId || String((c as { in_reply_to_id?: number }).in_reply_to_id ?? '') === rootId) thread.push(prChatComment(c, 'REVIEW'));
      }
      if (data.length < 100) break;
    }
    thread.sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
    return thread.slice(-max);
  }

  /** The user's effective role on the repository, including team and organization grants. */
  async getUserRepositoryPermission(owner: string, repo: string, username: string, signal?: AbortSignal): Promise<{ userId: string; permission: string; roleName: string }> {
    const { data } = await this.octokit.repos.getCollaboratorPermissionLevel({ owner, repo, username,
      request: { timeout: 10_000, ...(signal ? { signal } : {}) } });
    return { userId: String(data.user?.id ?? ''), permission: String(data.permission ?? 'none'),
      roleName: String((data as { role_name?: string }).role_name ?? '') };
  }

  /** Replies inside an existing review-comment thread. `rootCommentId` must be the thread's first comment. */
  async replyToReviewComment(owner: string, repo: string, pullNumber: number, rootCommentId: number, body: string, signal?: AbortSignal): Promise<CommentPostResult> {
    try {
      const { data } = await this.octokit.pulls.createReplyForReviewComment({ owner, repo, pull_number: pullNumber,
        comment_id: rootCommentId, body, ...(signal ? { request: { signal, timeout: 10_000 } } : {}) });
      return { ok: true, id: String(data.id), url: data.html_url };
    } catch (err) {
      return classifyCommentError(err);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Test-draft PR plumbing                                                   */
  /*                                                                          */
  /* These back the "create a test PR" flow. They are deliberately explicit   */
  /* and few: a branch, a file write, a PR lookup and a PR create. Each is    */
  /* idempotent-friendly so a retried request cannot create duplicates.       */
  /* ---------------------------------------------------------------------- */

  /**
   * Head commit SHA of a branch, or null when the branch does not exist.
   *
   * Used both to read the current base (for staleness detection) and to test
   * whether our draft branch already exists on retry.
   */
  async getBranchHeadSha(owner: string, repo: string, branch: string): Promise<string | null> {
    try {
      const { data } = await this.octokit.git.getRef({
        owner,
        repo,
        ref: `heads/${branch}`,
      });
      return data.object.sha;
    } catch (err: any) {
      const status = err.status ?? err?.response?.status;
      if (status === 404) return null;
      throw err;
    }
  }

  /** Creates a branch pointing at `sha`. Assumes it does not already exist. */
  async createBranch(owner: string, repo: string, branch: string, sha: string): Promise<void> {
    await this.octokit.git.createRef({
      owner,
      repo,
      ref: `refs/heads/${branch}`,
      sha,
    });
  }

  /**
   * Creates or updates a file on `branch` and returns the resulting commit SHA.
   *
   * Existing files need their blob SHA in the update payload, so the current
   * file is looked up first. A 404 simply means "create".
   */
  async upsertFile(
    owner: string,
    repo: string,
    path: string,
    content: string,
    message: string,
    branch: string,
  ): Promise<string> {
    let existingSha: string | undefined;
    try {
      const { data } = await this.octokit.repos.getContent({ owner, repo, path, ref: branch });
      if (!Array.isArray(data) && 'sha' in data) existingSha = data.sha;
    } catch (err: any) {
      const status = err.status ?? err?.response?.status;
      if (status !== 404) throw err;
    }

    const { data } = await this.octokit.repos.createOrUpdateFileContents({
      owner,
      repo,
      path,
      message,
      content: Buffer.from(content, 'utf-8').toString('base64'),
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    });

    return data.commit.sha ?? '';
  }

  /**
   * Finds an open PR whose head is `owner:branch`, or null.
   *
   * This is the idempotency guard: before opening a PR we check whether a
   * previous attempt already opened one for the same draft branch.
   */
  async findPullRequestByHead(
    owner: string,
    repo: string,
    head: string,
    base?: string,
  ): Promise<{ number: number; htmlUrl: string } | null> {
    const { data } = await this.octokit.pulls.list({
      owner,
      repo,
      head,
      // Include closed PRs too: a retry after a successful create (but a lost
      // response/database write) must not open a second PR for this draft.
      state: 'all',
      per_page: 10,
      ...(base ? { base } : {}),
    });
    const pr = data[0];
    return pr ? { number: pr.number, htmlUrl: pr.html_url } : null;
  }

  /** Opens a pull request and returns its number and URL. */
  async createPullRequest(
    owner: string,
    repo: string,
    title: string,
    head: string,
    base: string,
    body: string,
  ): Promise<{ number: number; htmlUrl: string }> {
    const { data } = await this.octokit.pulls.create({
      owner,
      repo,
      title,
      head,
      base,
      body,
    });
    return { number: data.number, htmlUrl: data.html_url };
  }
}

