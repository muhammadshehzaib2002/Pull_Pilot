import type { Response } from 'express';
import prisma from '../../config/prisma';
import { prChatQueue } from '../../config/pr-chat-queue';
import { redisConnection } from '../../config/redis';
import { chatEnabled, chatHandles, chatLimits, CHAT_IDEMPOTENCY_SECONDS, CHAT_WINDOW_SECONDS } from './settings';
import { chatTrigger, isAutomatedComment, type ChatTrigger } from './trigger';
import { chatKeys, redisChatStore, type ChatStore } from './store';

export type ChatCommentKind = 'ISSUE' | 'REVIEW';

/** Queue payload. It carries identifiers only; the worker re-reads the comment from GitHub. */
export interface PrChatJobData {
  version: 1;
  mode: 'ANSWER' | 'LIMIT_NOTICE';
  repositoryId: string;
  userId: string;
  githubRepoId: string;
  githubInstallationId: string | null;
  fullName: string;
  prNumber: number;
  kind: ChatCommentKind;
  commentId: string;
  authorId: string;
  inReplyToId?: string;
  trigger: ChatTrigger;
}

type ParsedEvent =
  | { skip: string }
  | { skip?: undefined; kind: ChatCommentKind; prNumber: number; commentId: string; authorId: string;
      inReplyToId?: string; trigger: ChatTrigger; githubRepoId: number; fullName: string; installationId: number | null };

const positiveId = (value: unknown): string | null => {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  return /^[1-9]\d{0,18}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : null;
};

/** GitHub's own label for people inside the repository; anyone else must be the pull request's author. */
const MEMBER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

function mayBeAnswered(kind: ChatCommentKind, payload: any, comment: any, authorId: string): boolean {
  const association = typeof comment?.author_association === 'string' ? comment.author_association.toUpperCase() : '';
  if (MEMBER_ASSOCIATIONS.has(association)) return true;
  const prAuthorId = positiveId(kind === 'ISSUE' ? payload?.issue?.user?.id : payload?.pull_request?.user?.id);
  return prAuthorId !== null && prAuthorId === authorId;
}

/** Cheap, synchronous filtering. Nothing here reads the network or the database. */
export function parseChatEvent(event: string, payload: any, handles = chatHandles()): ParsedEvent {
  if (payload?.action !== 'created') {
    const action = typeof payload?.action === 'string' && /^[a-z_]{1,32}$/.test(payload.action) ? payload.action : 'unknown';
    return { skip: `action-${action}-ignored` };
  }
  const kind: ChatCommentKind = event === 'issue_comment' ? 'ISSUE' : 'REVIEW';
  if (kind === 'ISSUE' && !payload?.issue?.pull_request) return { skip: 'not-a-pull-request' };
  const prNumber = Number(kind === 'ISSUE' ? payload?.issue?.number : payload?.pull_request?.number);
  const comment = payload?.comment;
  const commentId = positiveId(comment?.id), authorId = positiveId(comment?.user?.id);
  const githubRepoId = Number(positiveId(payload?.repository?.id));
  const fullName = payload?.repository?.full_name;
  if (!Number.isSafeInteger(prNumber) || prNumber <= 0 || !commentId || !authorId || !githubRepoId ||
      typeof fullName !== 'string' || typeof comment?.body !== 'string') {
    return { skip: 'invalid-comment-payload' };
  }
  if (isAutomatedComment({ body: comment.body, authorType: comment.user?.type, authorLogin: comment.user?.login,
    viaApp: Boolean(comment.performed_via_github_app), senderType: payload?.sender?.type })) {
    return { skip: 'automated-comment' };
  }
  const inReplyToId = kind === 'REVIEW' ? positiveId(comment.in_reply_to_id) ?? undefined : undefined;
  const trigger = chatTrigger(comment.body, handles, inReplyToId);
  if (!trigger) return { skip: 'not-addressed-to-pullpilot' };
  // Only people who could be answered may use the daily limits. The worker still checks write access with
  // GitHub before answering; this early filter just stops strangers on public repositories using up the quota.
  if (!mayBeAnswered(kind, payload, comment, authorId)) return { skip: 'requester-not-allowed' };
  const installationId = positiveId(payload?.installation?.id);
  return { kind, prNumber, commentId, authorId, inReplyToId, trigger, githubRepoId, fullName,
    installationId: installationId ? Number(installationId) : null };
}

export interface IntakeDeps {
  store: ChatStore;
  enqueue(data: PrChatJobData, jobId: string): Promise<unknown>;
  now(): number;
}

const defaultDeps = (): IntakeDeps => ({
  store: redisChatStore(redisConnection as never),
  enqueue: (data, jobId) => prChatQueue.add(data.mode === 'ANSWER' ? 'pr-chat-answer' : 'pr-chat-limit-notice', data, { jobId }),
  now: () => Date.now(),
});

/**
 * Accepts `issue_comment` and `pull_request_review_comment` deliveries that the
 * signature middleware already verified. It only filters, claims the comment ID
 * and queues; it never calls GitHub or a model while the webhook waits.
 */
export async function handlePrChatWebhook(event: string, payload: any, res: Response, deps: IntakeDeps = defaultDeps()) {
  let limits: ReturnType<typeof chatLimits>;
  try {
    if (!chatEnabled()) return res.status(200).json({ status: 'SKIPPED', reason: 'chat-disabled' });
    limits = chatLimits();
  } catch {
    console.error('PR chat settings are invalid; REVIEW_CHAT_* values must be valid.');
    return res.status(500).json({ error: 'PR chat configuration invalid' });
  }

  const parsed = parseChatEvent(event, payload);
  if (parsed.skip !== undefined) return res.status(200).json({ status: 'SKIPPED', reason: parsed.skip });

  try {
    const installationId = parsed.installationId ? BigInt(parsed.installationId) : null;
    const repos = await prisma.repository.findMany({
      where: { githubRepoId: BigInt(parsed.githubRepoId), isActive: true,
        ...(installationId ? { installation: { githubInstallationId: installationId } } : { installationId: null }) },
      include: { installation: true },
      take: 2,
    });
    if (repos.length > 1) return res.status(200).json({ status: 'SKIPPED', reason: 'ambiguous-repository-ownership' });
    const repo = repos[0];
    if (!repo) return res.status(200).json({ status: 'SKIPPED', reason: 'inactive-repository' });
    if (repo.installation && repo.installation.userId !== repo.userId) {
      return res.status(200).json({ status: 'SKIPPED', reason: 'repository-ownership-mismatch' });
    }

    if (parsed.trigger === 'THREAD_QUESTION') {
      // A question without a mention is only for us when it replies to one of our own inline comments.
      const ours = await prisma.commentDelivery.findFirst({
        where: { repositoryId: repo.id, kind: 'INLINE', githubCommentId: parsed.inReplyToId!, state: 'DELIVERED' },
        select: { id: true },
      });
      if (!ours) return res.status(200).json({ status: 'SKIPPED', reason: 'not-addressed-to-pullpilot' });
    }

    const seenKey = chatKeys.seen(repo.id, parsed.kind, parsed.commentId);
    if (!await deps.store.claim(seenKey, CHAT_IDEMPOTENCY_SECONDS)) {
      return res.status(200).json({ status: 'DUPLICATE', reason: 'comment-already-accepted' });
    }

    const window = Math.floor(deps.now() / 1000 / CHAT_WINDOW_SECONDS);
    const prCount = await deps.store.increment(chatKeys.pullRequestWindow(repo.id, parsed.prNumber, window), CHAT_WINDOW_SECONDS);
    const overPr = prCount > limits.perPullRequest;
    const repoCount = overPr ? 0 : await deps.store.increment(chatKeys.repositoryWindow(repo.id, window), CHAT_WINDOW_SECONDS);
    const overRepo = !overPr && repoCount > limits.perRepository;
    // Exactly one notice when a pull request first goes over its limit; later requests are ignored silently.
    const notice = overPr && prCount === limits.perPullRequest + 1;
    if ((overPr || overRepo) && !notice) {
      return res.status(200).json({ status: 'SKIPPED', reason: overPr ? 'pull-request-chat-limit' : 'repository-chat-limit' });
    }

    const data: PrChatJobData = {
      version: 1, mode: notice ? 'LIMIT_NOTICE' : 'ANSWER', repositoryId: repo.id, userId: repo.userId,
      githubRepoId: String(parsed.githubRepoId), githubInstallationId: parsed.installationId ? String(parsed.installationId) : null,
      fullName: repo.fullName, prNumber: parsed.prNumber, kind: parsed.kind, commentId: parsed.commentId,
      authorId: parsed.authorId, ...(parsed.inReplyToId ? { inReplyToId: parsed.inReplyToId } : {}), trigger: parsed.trigger,
    };
    try {
      await deps.enqueue(data, `chat-${repo.id}-${parsed.kind.toLowerCase()}-${parsed.commentId}`);
    } catch (error) {
      // Let a redelivery try again rather than losing the request.
      await deps.store.release(seenKey).catch(() => undefined);
      throw error;
    }
    return res.status(202).json({ status: notice ? 'LIMIT_NOTICE_QUEUED' : 'QUEUED' });
  } catch {
    console.error('PR chat webhook could not be accepted; GitHub may redeliver it.');
    return res.status(500).json({ error: 'Internal processing error' });
  }
}
