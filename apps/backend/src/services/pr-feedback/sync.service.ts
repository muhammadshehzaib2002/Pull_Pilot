/**
 * Reads one pull request's feedback from GitHub and stores it as signals on
 * the comments Pull Pilot posted.
 *
 * The sync is "state of the world": the same GitHub state always produces the
 * same rows, keyed by (deliveryId, signalKey). A re-delivered webhook or a
 * repeated poll therefore rewrites nothing, and a removed reaction or deleted
 * reply is removed only when GitHub's listing for that comment was complete.
 *
 * Only people GitHub reports with write/admin access count. Bots, apps and the
 * identity Pull Pilot posts as never count. Reply text is classified in memory
 * and dropped; only the classification is stored.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../config/prisma';
import { normalizeStoredSuggestions, type AiSuggestion } from '../ai/finding-taxonomy';
import { findingIdentity } from '../historical/occurrence.service';
import { generateFingerprint } from '../historical/fingerprint.service';
import { historyCutoff } from '../historical/state';
import { evaluateAddressed, type CompareResult } from './addressed';
import { classifyReply, isAutomatedActor, mapReaction, REPLY_POLARITY, type Polarity } from './signals';
import { repositoryAllowsPrFeedback } from './settings';
import type { GitHubActor, PrFeedbackGitHub, PullState, ReactionRecord, ReviewThread } from './github-source';

export const SYNC_LIMITS = { maxPlans: 10, maxDeliveries: 300, maxActors: 25, maxCompares: 10 } as const;

export type CommentKind = 'INLINE' | 'PLEASE_CHECK' | 'SUMMARY';
export type SignalType = 'REACTION' | 'THREAD' | 'REPLY' | 'ADDRESSED';

export interface DeliveryContext {
  deliveryId: string; analysisJobId: string; repositoryId: string; prNumber: number;
  kind: CommentKind; githubCommentId: string; path: string | null; line: number | null;
  reviewedHeadSha: string; postingAuthorId: string;
  findingKey: string | null; occurrenceId: string | null; finding: AiSuggestion | null;
}

export interface DesiredSignal {
  repositoryId: string; analysisJobId: string; deliveryId: string; occurrenceId: string | null; findingKey: string | null;
  commentKind: CommentKind; prNumber: number; signalType: SignalType; signalKey: string; value: string; polarity: Polarity;
  actorKey: string | null; category: string | null; severity: string | null; source: string | null; ruleKey: string | null;
  fingerprint: string | null; evaluatedSha: string | null;
  /** UNRESOLVED is only recorded for a thread that was resolved before. */
  onlyIfExists?: boolean;
}

export interface GitHubSnapshot {
  pull: PullState;
  threads: ReviewThread[];
  threadsComplete: boolean;
  summaryReactions: Map<string, { reactions: ReactionRecord[]; complete: boolean }>;
  compares: Map<string, CompareResult | null>;
  /** GitHub user ids with write/admin access. */
  allowed: Set<string>;
  /** Some actors could not be checked (cap reached); never delete on this pass. */
  actorsCapped: boolean;
}

export const actorKey = (repositoryId: string, githubUserId: string) =>
  createHash('sha256').update(`pr-feedback-actor-v1:${repositoryId}:${githubUserId}`).digest('hex');

function botHandles(): string[] {
  const slug = process.env.GITHUB_APP_SLUG?.trim();
  return slug ? [slug, `${slug}[bot]`] : [];
}

function base(d: DeliveryContext): Omit<DesiredSignal, 'signalType' | 'signalKey' | 'value' | 'polarity' | 'actorKey' | 'evaluatedSha'> {
  const f = d.finding;
  return { repositoryId: d.repositoryId, analysisJobId: d.analysisJobId, deliveryId: d.deliveryId, occurrenceId: d.occurrenceId,
    findingKey: d.findingKey, commentKind: d.kind, prNumber: d.prNumber,
    category: f?.agentType ?? null, severity: f?.priority ?? null, source: f ? (f.source ?? 'LLM') : null,
    ruleKey: f?.ruleKeys?.[0] ?? null, fingerprint: f ? generateFingerprint(f) : null };
}

/** Every person whose access must be checked before their signals count. */
export function candidateActors(deliveries: DeliveryContext[], snapshot: Pick<GitHubSnapshot, 'threads' | 'summaryReactions'>): GitHubActor[] {
  const byComment = new Map(snapshot.threads.map(t => [t.comments[0]?.databaseId, t]));
  const out = new Map<string, GitHubActor>();
  const add = (a: GitHubActor | null, postingAuthorId: string) => { if (a && !isAutomatedActor(a, postingAuthorId)) out.set(a.id, a); };
  for (const d of deliveries) {
    if (d.kind === 'SUMMARY') {
      for (const r of snapshot.summaryReactions.get(d.deliveryId)?.reactions ?? []) add(r.user, d.postingAuthorId);
      continue;
    }
    const thread = byComment.get(d.githubCommentId);
    if (!thread) continue;
    if (thread.isResolved) add(thread.resolvedBy, d.postingAuthorId);
    for (const r of thread.comments[0].reactions) add(r.user, d.postingAuthorId);
    for (const c of thread.comments.slice(1)) add(c.author, d.postingAuthorId);
  }
  return [...out.values()];
}

/** Pure: GitHub state + access results -> the rows that should exist. */
export function buildDesiredSignals(deliveries: DeliveryContext[], snapshot: GitHubSnapshot): { desired: DesiredSignal[]; authoritative: Set<string> } {
  const desired: DesiredSignal[] = [];
  const authoritative = new Set<string>();
  const byComment = new Map(snapshot.threads.map(t => [t.comments[0]?.databaseId, t]));
  const handles = botHandles();
  const counts = (a: GitHubActor | null, d: DeliveryContext): a is GitHubActor =>
    !!a && !isAutomatedActor(a, d.postingAuthorId) && snapshot.allowed.has(a.id);

  const reactions = (d: DeliveryContext, list: ReactionRecord[]) => {
    for (const r of list) {
      const mapped = mapReaction(r.content);
      if (!mapped || !counts(r.user, d)) continue;
      const key = actorKey(d.repositoryId, r.user.id);
      desired.push({ ...base(d), signalType: 'REACTION', signalKey: `reaction:${key}:${mapped.value}`, value: mapped.value,
        polarity: mapped.polarity, actorKey: key, evaluatedSha: null });
    }
  };

  for (const d of deliveries) {
    if (d.kind === 'SUMMARY') {
      const summary = snapshot.summaryReactions.get(d.deliveryId);
      if (!summary) continue;
      reactions(d, summary.reactions);
      if (summary.complete && !snapshot.actorsCapped) authoritative.add(d.deliveryId);
      continue;
    }
    const thread = byComment.get(d.githubCommentId);
    if (thread) {
      const root = thread.comments[0];
      reactions(d, root.reactions);
      for (const reply of thread.comments.slice(1)) {
        if (!counts(reply.author, d)) continue;
        const value = classifyReply(reply.body, handles);
        if (!value) continue; // Addressed to Pull Pilot: handled by the chat feature.
        const key = actorKey(d.repositoryId, reply.author.id);
        desired.push({ ...base(d), signalType: 'REPLY', signalKey: `reply:${reply.databaseId}`, value,
          polarity: REPLY_POLARITY[value], actorKey: key, evaluatedSha: null });
      }
      if (thread.isResolved && counts(thread.resolvedBy, d)) {
        desired.push({ ...base(d), signalType: 'THREAD', signalKey: 'thread', value: 'RESOLVED', polarity: 'NEUTRAL',
          actorKey: actorKey(d.repositoryId, thread.resolvedBy.id), evaluatedSha: null });
      } else if (!thread.isResolved) {
        desired.push({ ...base(d), signalType: 'THREAD', signalKey: 'thread', value: 'UNRESOLVED', polarity: 'NEUTRAL',
          actorKey: null, evaluatedSha: null, onlyIfExists: true });
      }
      if (thread.commentsComplete && root.reactionsComplete && !snapshot.actorsCapped) authoritative.add(d.deliveryId);
    }
    // Addressed rate: only once a later commit exists on the PR.
    if (snapshot.pull.headSha && snapshot.pull.headSha !== d.reviewedHeadSha && snapshot.compares.has(d.reviewedHeadSha)) {
      const value = evaluateAddressed(snapshot.compares.get(d.reviewedHeadSha) ?? null, { path: d.path, line: d.line }, thread?.isOutdated);
      desired.push({ ...base(d), signalType: 'ADDRESSED', signalKey: 'addressed', value,
        polarity: value === 'ADDRESSED' ? 'POSITIVE' : 'NEUTRAL', actorKey: null, evaluatedSha: snapshot.pull.headSha });
    }
  }
  return { desired, authoritative };
}

type PlanRow = Prisma.ReviewDeliveryPlanGetPayload<{ include: { deliveries: true; analysisJob: { select: { id: true; results: true } } } }>;

function artifactFindings(results: unknown) {
  const r = results && typeof results === 'object' && !Array.isArray(results) ? results as Record<string, unknown> : {};
  return { confirmed: normalizeStoredSuggestions(Array.isArray(results) ? results : r.suggestions ?? []),
    pleaseCheck: normalizeStoredSuggestions(r.pleaseCheckSuggestions ?? []), config: r.config as { pr_feedback?: boolean } | undefined };
}

export type SyncOutcome =
  | { status: 'synced'; written: number; removed: number; open: boolean }
  | { status: 'skipped'; reason: string; open?: boolean };

export async function syncPullRequestFeedback(repositoryId: string, prNumber: number, github: PrFeedbackGitHub): Promise<SyncOutcome> {
  const repository = await prisma.repository.findFirst({ where: { id: repositoryId, isActive: true } });
  if (!repository) return { status: 'skipped', reason: 'repository-unavailable' };
  const [owner, repo] = repository.fullName.split('/');
  const plans: PlanRow[] = await prisma.reviewDeliveryPlan.findMany({
    where: { prNumber, analysisJob: { repositoryId, eventType: 'PULL_REQUEST', referenceId: String(prNumber), createdAt: { gte: historyCutoff() } } },
    include: { deliveries: { where: { state: 'DELIVERED', githubCommentId: { not: null } }, orderBy: { deliveryKey: 'asc' } },
      analysisJob: { select: { id: true, results: true } } },
    orderBy: { createdAt: 'desc' }, take: SYNC_LIMITS.maxPlans,
  });
  if (!plans.length) return { status: 'skipped', reason: 'no-posted-comments' };
  if (!repositoryAllowsPrFeedback(artifactFindings(plans[0].analysisJob.results).config)) {
    // The newest reviewed .aipr.yml opted out: forget what was learned on this PR.
    await prisma.prFeedbackSignal.deleteMany({ where: { repositoryId, prNumber } });
    return { status: 'skipped', reason: 'repository-opted-out' };
  }

  const occurrences = await prisma.findingOccurrence.findMany({
    where: { repositoryId, analysisJobId: { in: plans.map(p => p.analysisJobId) }, superseded: false },
    select: { id: true, analysisJobId: true, findingKey: true },
  });
  const occurrenceId = new Map(occurrences.map(o => [`${o.analysisJobId}:${o.findingKey}`, o.id]));
  const deliveries: DeliveryContext[] = [];
  for (const plan of plans) {
    const { confirmed, pleaseCheck } = artifactFindings(plan.analysisJob.results);
    const confirmedByKey = new Map(confirmed.map(f => [findingIdentity(f), f]));
    const pleaseCheckByKey = new Map(pleaseCheck.map(f => [findingIdentity(f), f]));
    for (const row of plan.deliveries) {
      if (deliveries.length >= SYNC_LIMITS.maxDeliveries || !row.githubCommentId) break;
      const finding = row.findingKey ? confirmedByKey.get(row.findingKey) ?? pleaseCheckByKey.get(row.findingKey) ?? null : null;
      const kind: CommentKind = row.kind === 'SUMMARY' ? 'SUMMARY'
        : row.findingKey && !confirmedByKey.has(row.findingKey) && pleaseCheckByKey.has(row.findingKey) ? 'PLEASE_CHECK' : 'INLINE';
      deliveries.push({ deliveryId: row.id, analysisJobId: plan.analysisJobId, repositoryId, prNumber, kind,
        githubCommentId: row.githubCommentId, path: row.path, line: row.line, reviewedHeadSha: plan.headSha,
        postingAuthorId: plan.expectedAuthorId, findingKey: row.findingKey,
        occurrenceId: row.findingKey ? occurrenceId.get(`${plan.analysisJobId}:${row.findingKey}`) ?? null : null, finding });
    }
  }
  if (!deliveries.length) return { status: 'skipped', reason: 'no-posted-comments' };

  const pull = await github.getPullRequest(owner, repo, prNumber);
  const inline = deliveries.filter(d => d.kind !== 'SUMMARY');
  const listing = inline.length ? await github.listReviewThreads(owner, repo, prNumber) : { threads: [], complete: true };
  const summaryReactions = new Map<string, { reactions: ReactionRecord[]; complete: boolean }>();
  for (const d of deliveries.filter(x => x.kind === 'SUMMARY')) {
    summaryReactions.set(d.deliveryId, await github.listIssueCommentReactions(owner, repo, d.githubCommentId));
  }
  const compares = new Map<string, CompareResult | null>();
  for (const sha of [...new Set(inline.map(d => d.reviewedHeadSha))]) {
    if (sha === pull.headSha) continue;
    if (compares.size >= SYNC_LIMITS.maxCompares) break;
    compares.set(sha, await github.compare(owner, repo, sha, pull.headSha));
  }
  const candidates = candidateActors(deliveries, { threads: listing.threads, summaryReactions });
  const allowed = new Set<string>();
  for (const a of candidates.slice(0, SYNC_LIMITS.maxActors)) if (await github.hasWriteAccess(owner, repo, a)) allowed.add(a.id);
  const snapshot: GitHubSnapshot = { pull, threads: listing.threads, threadsComplete: listing.complete, summaryReactions, compares,
    allowed, actorsCapped: candidates.length > SYNC_LIMITS.maxActors };
  const { desired, authoritative } = buildDesiredSignals(deliveries, snapshot);
  const { written, removed } = await persistSignals(repositoryId, deliveries.map(d => d.deliveryId), desired, authoritative);
  return { status: 'synced', written, removed, open: pull.state === 'open' };
}

const sameSignal = (a: { value: string; polarity: string; actorKey: string | null; evaluatedSha: string | null; occurrenceId: string | null },
  b: DesiredSignal) => a.value === b.value && a.polarity === b.polarity && a.actorKey === b.actorKey &&
  a.evaluatedSha === b.evaluatedSha && a.occurrenceId === b.occurrenceId;

/** Idempotent write: unchanged rows are not touched; stale ones are removed only for authoritative listings. */
export async function persistSignals(repositoryId: string, deliveryIds: string[], desired: DesiredSignal[], authoritative: Set<string>) {
  return prisma.$transaction(async tx => {
    if (!await tx.repository.findFirst({ where: { id: repositoryId, isActive: true }, select: { id: true } })) return { written: 0, removed: 0 };
    const existing = await tx.prFeedbackSignal.findMany({ where: { repositoryId, deliveryId: { in: deliveryIds } } });
    const current = new Map(existing.map(row => [`${row.deliveryId}|${row.signalKey}`, row]));
    const wanted = new Set<string>();
    let written = 0;
    for (const signal of desired) {
      const key = `${signal.deliveryId}|${signal.signalKey}`;
      const previous = current.get(key);
      wanted.add(key);
      if (signal.onlyIfExists && !previous) continue;
      if (previous && sameSignal(previous, signal)) continue;
      const { onlyIfExists: _onlyIfExists, ...data } = signal;
      const row = { ...data, category: data.category as Prisma.PrFeedbackSignalCreateManyInput['category'],
        severity: data.severity as Prisma.PrFeedbackSignalCreateManyInput['severity'] };
      await tx.prFeedbackSignal.upsert({ where: { deliveryId_signalKey: { deliveryId: signal.deliveryId, signalKey: signal.signalKey } },
        create: row, update: { value: row.value, polarity: row.polarity, actorKey: row.actorKey, evaluatedSha: row.evaluatedSha,
          occurrenceId: row.occurrenceId, category: row.category, severity: row.severity, source: row.source, ruleKey: row.ruleKey,
          fingerprint: row.fingerprint, observedAt: new Date() } });
      written++;
    }
    const stale = existing.filter(row => authoritative.has(row.deliveryId) && ['REACTION', 'REPLY'].includes(row.signalType) &&
      !wanted.has(`${row.deliveryId}|${row.signalKey}`)).map(row => row.id);
    if (stale.length) await tx.prFeedbackSignal.deleteMany({ where: { id: { in: stale } } });
    return { written, removed: stale.length };
  }, { timeout: 15000 });
}
