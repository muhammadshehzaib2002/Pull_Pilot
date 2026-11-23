/**
 * When to read a PR's feedback from GitHub.
 *
 * GitHub sends no webhook for reactions, so webhooks only schedule a durable,
 * debounced sync row; the worker then does a bounded read. Triggers:
 *   - pull_request opened/reopened: a first poll after a few hours;
 *   - pull_request synchronize/closed: a later commit or the merge, for the
 *     addressed rate (closed is the final pass);
 *   - pull_request_review_thread resolved/unresolved;
 *   - pull_request_review_comment replies (not from bots).
 * After each sync of an open PR a few follow-up polls are scheduled, then it
 * stops until the next webhook.
 */
import { randomUUID } from 'node:crypto';
import prisma from '../../config/prisma';
import { githubRateLimitRetryAt } from '../review-backoff';
import { historyCutoff } from '../historical/state';
import { prFeedbackEnabledSafe } from './settings';
import type { PrFeedbackGitHub } from './github-source';
import type { SyncOutcome } from './sync.service';

export const SCHEDULE = {
  debounceMs: 60_000,
  firstPollMs: 6 * 3600_000,
  refreshMs: 6 * 3600_000,
  maxRefreshes: 4,
  claimMs: 5 * 60_000,
  maxAttempts: 5,
  batch: 5,
  tickMs: 30_000,
} as const;

export interface FeedbackTrigger { prNumber: number; delayMs: number; reason: string }

/** Pure: does this webhook delivery warrant a feedback sync, and when? */
export function feedbackTrigger(event: string, payload: any): FeedbackTrigger | null {
  const senderIsBot = payload?.sender?.type === 'Bot' || /\[bot\]$/i.test(String(payload?.sender?.login ?? ''));
  const number = Number(payload?.pull_request?.number);
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  const action = String(payload?.action ?? '');
  if (event === 'pull_request') {
    if (action === 'opened' || action === 'reopened') return { prNumber: number, delayMs: SCHEDULE.firstPollMs, reason: `pull_request.${action}` };
    if (action === 'synchronize' || action === 'closed') return { prNumber: number, delayMs: SCHEDULE.debounceMs, reason: `pull_request.${action}` };
    return null;
  }
  if (senderIsBot) return null;
  if (event === 'pull_request_review_thread' && (action === 'resolved' || action === 'unresolved')) {
    return { prNumber: number, delayMs: SCHEDULE.debounceMs, reason: `review_thread.${action}` };
  }
  if (event === 'pull_request_review_comment' && ['created', 'edited', 'deleted'].includes(action) && payload?.comment?.in_reply_to_id) {
    return { prNumber: number, delayMs: SCHEDULE.debounceMs, reason: `review_comment.${action}` };
  }
  return null;
}

/** Move a PR's sync earlier (never later). Re-delivered webhooks collapse into one row. */
export async function schedulePrFeedbackSync(repositoryId: string, trigger: FeedbackTrigger, now = new Date()) {
  const dueAt = new Date(now.getTime() + trigger.delayMs);
  const key = { repositoryId_prNumber: { repositoryId, prNumber: trigger.prNumber } };
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await prisma.prFeedbackSync.findUnique({ where: key });
    if (existing) {
      await prisma.prFeedbackSync.updateMany({ where: { id: existing.id }, data: {
        reason: trigger.reason, refreshes: 0, attempts: 0,
        ...(existing.dueAt.getTime() > dueAt.getTime() ? { dueAt } : {}),
      } });
      return;
    }
    try {
      await prisma.prFeedbackSync.create({ data: { repositoryId, prNumber: trigger.prNumber, reason: trigger.reason, dueAt } });
      return;
    } catch (error) {
      if ((error as { code?: string })?.code !== 'P2002') throw error;
    }
  }
}

/** Called by the webhook controller. Never throws and never blocks a review. */
export async function schedulePrFeedbackFromWebhook(event: string, payload: unknown, repository: { id: string }): Promise<boolean> {
  try {
    if (!prFeedbackEnabledSafe()) return false;
    const trigger = feedbackTrigger(event, payload);
    if (!trigger) return false;
    await schedulePrFeedbackSync(repository.id, trigger);
    return true;
  } catch {
    console.warn('[PR feedback] Could not schedule a feedback sync; the next PR event will retry.');
    return false;
  }
}

/**
 * For events the PR chat handler answers first (review comment replies): find the
 * connected repository with the same tenancy rules as the webhook controller and
 * schedule a sync. Never throws and never changes the chat response.
 */
export async function schedulePrFeedbackForCommentEvent(event: string, payload: any): Promise<boolean> {
  try {
    if (!prFeedbackEnabledSafe() || !feedbackTrigger(event, payload)) return false;
    const githubRepoId = payload?.repository?.id;
    if (!githubRepoId) return false;
    const installationId = payload?.installation?.id ? BigInt(payload.installation.id) : null;
    const repos = await prisma.repository.findMany({
      where: { githubRepoId: BigInt(githubRepoId), isActive: true,
        ...(installationId ? { installation: { githubInstallationId: installationId } } : { installationId: null }) },
      select: { id: true }, take: 2,
    });
    if (repos.length !== 1) return false;
    return await schedulePrFeedbackFromWebhook(event, payload, repos[0]);
  } catch {
    console.warn('[PR feedback] Could not schedule a feedback sync; the next PR event will retry.');
    return false;
  }
}

export type SourceFactory = (repository: { id: string; installation: { githubInstallationId: bigint } | null }) => Promise<PrFeedbackGitHub>;
export type SyncRunner = (repositoryId: string, prNumber: number, github: PrFeedbackGitHub) => Promise<SyncOutcome>;

/** One bounded pass: claim at most SCHEDULE.batch due rows and sync them one by one. */
export async function runDuePrFeedbackSyncs(source: SourceFactory, run: SyncRunner, now = () => new Date()) {
  if (!prFeedbackEnabledSafe()) return 0;
  const due = await prisma.prFeedbackSync.findMany({
    where: { dueAt: { lte: now() }, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { lt: now() } }] },
    orderBy: { dueAt: 'asc' }, take: SCHEDULE.batch,
  });
  let processed = 0;
  for (const row of due) {
    const claimToken = randomUUID();
    const claimed = await prisma.prFeedbackSync.updateMany({
      where: { id: row.id, dueAt: row.dueAt, claimToken: row.claimToken },
      data: { claimToken, claimExpiresAt: new Date(now().getTime() + SCHEDULE.claimMs) },
    });
    if (!claimed.count) continue;
    processed++;
    // Settle only if no webhook moved the row meanwhile; otherwise just release it.
    const settle = async (data: { dueAt?: Date; delete?: boolean; attempts?: number; refreshes?: number; lastResult: string; synced?: boolean }) => {
      const mine = { id: row.id, claimToken, dueAt: row.dueAt };
      if (data.delete) {
        const gone = await prisma.prFeedbackSync.deleteMany({ where: mine });
        if (gone.count) return;
      } else if (data.dueAt) {
        const moved = await prisma.prFeedbackSync.updateMany({ where: mine, data: { dueAt: data.dueAt, claimToken: null, claimExpiresAt: null,
          lastResult: data.lastResult, ...(data.attempts !== undefined ? { attempts: data.attempts } : {}),
          ...(data.refreshes !== undefined ? { refreshes: data.refreshes } : {}), ...(data.synced ? { lastSyncedAt: now() } : {}) } });
        if (moved.count) return;
      }
      await prisma.prFeedbackSync.updateMany({ where: { id: row.id, claimToken }, data: { claimToken: null, claimExpiresAt: null,
        lastResult: data.lastResult, ...(data.synced ? { lastSyncedAt: now() } : {}) } });
    };
    try {
      const repository = await prisma.repository.findFirst({ where: { id: row.repositoryId, isActive: true }, include: { installation: true } });
      if (!repository) { await settle({ delete: true, lastResult: 'repository-unavailable' }); continue; }
      const outcome = await run(row.repositoryId, row.prNumber, await source(repository));
      const open = outcome.status === 'synced' ? outcome.open : outcome.open ?? false;
      if (open && row.refreshes < SCHEDULE.maxRefreshes) {
        await settle({ dueAt: new Date(now().getTime() + SCHEDULE.refreshMs), refreshes: row.refreshes + 1, attempts: 0,
          lastResult: outcome.status === 'synced' ? 'synced' : outcome.reason, synced: true });
      } else {
        await settle({ delete: true, lastResult: outcome.status === 'synced' ? 'synced' : outcome.reason, synced: true });
      }
    } catch (error) {
      // The scheduler's own clock, so retries line up with every other time it records.
      const retryAt = githubRateLimitRetryAt(error, now().getTime());
      if (retryAt !== undefined) {
        await settle({ dueAt: new Date(retryAt), lastResult: 'github-rate-limited' });
      } else if (row.attempts + 1 >= SCHEDULE.maxAttempts) {
        await settle({ delete: true, lastResult: 'failed' });
      } else {
        await settle({ dueAt: new Date(now().getTime() + 5 * 60_000 * 2 ** row.attempts), attempts: row.attempts + 1, lastResult: 'retrying' });
      }
      console.warn('[PR feedback] Feedback sync failed; it will be retried.');
    }
  }
  return processed;
}

/** Signals expire with the rest of the review history (90 days). */
export async function purgeExpiredPrFeedback() {
  const old = await prisma.prFeedbackSignal.findMany({ where: { analysisJob: { createdAt: { lt: historyCutoff() } } },
    select: { id: true }, take: 1000 });
  if (old.length) await prisma.prFeedbackSignal.deleteMany({ where: { id: { in: old.map(r => r.id) } } });
  return old.length;
}
