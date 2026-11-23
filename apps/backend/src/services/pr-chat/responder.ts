import type { AiProvider } from '@prisma/client';
import prisma from '../../config/prisma';
import type { GitHubService, PrChatComment } from '../github.service';
import type { AiPrConfig } from '../config.service';
import { DiffFilterService } from '../diff-filter.service';
import { findingIdentity } from '../historical/occurrence.service';
import { normalizeStoredSuggestions, type AiSuggestion } from '../ai/finding-taxonomy';
import { normalizeAiError } from '../ai/ai-request-policy';
import { promptByteLimit } from '../ai/prompt-budget';
import { investigationEnabled, type InvestigationOptions } from '../ai/investigation-types';
import { createReviewInvestigationTools, repositorySourceReader } from '../review-investigation-tools';
import { chatEnabled, chatHandles, CHAT_ANSWER_TIMEOUT_MS, CHAT_IDEMPOTENCY_SECONDS } from './settings';
import { chatTrigger, hasFeedbackCommand, isAutomatedComment, questionText, stripQuotedAndCode, CHAT_REPLY_MARKER } from './trigger';
import { chatKeys, type ChatStore } from './store';
import { buildChatPrompt, chatErrorCode, parseChatAnswer, renderChatNotice, renderChatReply, CHAT_LOOP_PROFILE,
  type ChatAnswer, type ChatErrorCode, type ChatThreadEntry } from './prompt';
import { recordChatFeedback, rejectionLabel } from './feedback';
import type { PrChatJobData } from './intake';

export type ChatGitHub = Pick<GitHubService, 'getRepoForUser' | 'getPullRequest' | 'getPrChatComment' | 'getPostingAuthorId' |
  'getUserRepositoryPermission' | 'listReviewThread' | 'fetchDiff' | 'getTree' | 'getFileContent' | 'replyToReviewComment' | 'createIssueComment'>;

export interface ChatModel {
  answerPrChat(request: { systemPrompt: string; userPrompt: string; signal?: AbortSignal }, investigation?: InvestigationOptions): Promise<unknown>;
  supportsInvestigation(): boolean;
}

export interface ResponderDeps {
  store: ChatStore;
  github(installationId: string | null): Promise<ChatGitHub>;
  model(provider: AiProvider, apiKey: string): ChatModel;
  decryptKey(vault: NonNullable<VaultRow>, ownerUserId: string): Promise<string>;
  loadConfig(github: ChatGitHub, owner: string, repo: string, ref: string): Promise<AiPrConfig>;
}
type VaultRow = { provider: AiProvider; encryptedGeminiKey: string; iv: string; authTag: string; salt: string; needsProviderConfirmation?: boolean } | null;

export type ChatOutcome =
  | { status: 'ANSWERED'; intent: ChatAnswer['intent']; feedback?: string; toolsUsed: boolean }
  | { status: 'NOTICE_POSTED' | 'ERROR_REPLIED'; reason: string }
  | { status: 'SKIPPED'; reason: string };

const MAX_FILE_DIFF_BYTES = 16 * 1024, MAX_PR_DIFF_BYTES = 24 * 1024, SOURCE_RADIUS = 40, MAX_SOURCE_CHARS = 8000;
const WRITE_PERMISSIONS = new Set(['admin', 'write']), WRITE_ROLES = new Set(['admin', 'maintain', 'write']);
const skip = (reason: string): ChatOutcome => ({ status: 'SKIPPED', reason });

function boundedBytes(text: string, max: number): string {
  if (Buffer.byteLength(text, 'utf8') <= max) return text;
  return Buffer.from(text, 'utf8').subarray(0, max).toString('utf8').replace(/�$/, '') + '\n[diff truncated]';
}

export function fileDiffSection(diff: string, path: string): string | null {
  for (const section of diff.split(/^(?=diff --git )/m)) {
    const header = section.split('\n', 1)[0];
    if (header.startsWith('diff --git ') && header.endsWith(` b/${path}`)) return section;
  }
  return null;
}

function storedFindings(results: unknown): AiSuggestion[] {
  if (!results || typeof results !== 'object') return [];
  const value = results as { suggestions?: unknown; pleaseCheckSuggestions?: unknown };
  return [...normalizeStoredSuggestions(value.suggestions ?? []), ...normalizeStoredSuggestions(value.pleaseCheckSuggestions ?? [])];
}

const validJob = (data: PrChatJobData) => data?.version === 1 && (data.mode === 'ANSWER' || data.mode === 'LIMIT_NOTICE') &&
  (data.kind === 'ISSUE' || data.kind === 'REVIEW') && /^\d+$/.test(data.commentId ?? '') && /^\d+$/.test(data.authorId ?? '') &&
  /^\d+$/.test(data.githubRepoId ?? '') && Number.isSafeInteger(data.prNumber) && data.prNumber > 0 &&
  typeof data.fullName === 'string' && /^[^/\s]+\/[^/\s]+$/.test(data.fullName) && (data.trigger === 'MENTION' || data.trigger === 'THREAD_QUESTION');

/**
 * Answers one queued PR chat request. Every check that decides whether to spend
 * the owner's AI key or post as Pull Pilot is repeated here against GitHub and
 * the database; the queue payload is never trusted for authorization.
 */
export async function processPrChatJob(data: PrChatJobData, deps: ResponderDeps): Promise<ChatOutcome> {
  if (!validJob(data)) return skip('invalid-job');
  if (!chatEnabled()) return skip('chat-disabled');
  const signal = AbortSignal.timeout(CHAT_ANSWER_TIMEOUT_MS);

  // 1. The repository is still connected, active and owned exactly as when the comment was accepted.
  const repo = await prisma.repository.findUnique({ where: { id: data.repositoryId },
    include: { installation: true, user: { include: { vault: true } } } });
  if (!repo || !repo.isActive || repo.userId !== data.userId || repo.githubRepoId.toString() !== data.githubRepoId || repo.fullName !== data.fullName) {
    return skip('repository-unavailable');
  }
  const installationId = repo.installation?.githubInstallationId.toString() ?? null;
  if ((repo.installation && repo.installation.userId !== repo.userId) || installationId !== data.githubInstallationId) {
    return skip('repository-ownership-changed');
  }
  const [owner, name] = repo.fullName.split('/');
  const gh = await deps.github(installationId);
  const ownerAccess = () => gh.getRepoForUser(owner, name, repo.user.githubId, {
    expectedRepoId: data.githubRepoId, requireMembership: repo.isPrivate, requireWrite: true, signal });
  try { await ownerAccess(); } catch { return skip('repository-access-unverified'); }

  // 2. The pull request, and the comment as GitHub reports it now (it may have been deleted or edited).
  const pull = await gh.getPullRequest(owner, name, data.prNumber, signal);
  if (pull.state !== 'open') return skip('pull-request-not-open');
  if (String(pull.base?.repo?.id ?? '') !== data.githubRepoId) return skip('pull-request-repository-mismatch');
  const comment = await gh.getPrChatComment(owner, name, data.kind, Number(data.commentId), signal);
  if (!comment) return skip('comment-deleted');
  if (comment.pullNumber !== data.prNumber || comment.authorId !== data.authorId) return skip('comment-identity-changed');
  if (isAutomatedComment(comment)) return skip('automated-comment');
  const postingId = await gh.getPostingAuthorId(signal);
  if (comment.authorId === postingId) return skip('own-comment');
  const handles = chatHandles();
  const trigger = chatTrigger(comment.body, handles, comment.inReplyToId);
  if (!trigger || (trigger === 'THREAD_QUESTION' && comment.inReplyToId !== data.inReplyToId)) return skip('no-longer-addressed-to-pullpilot');

  // 3. Only the PR author and people with write, maintain or admin access are answered.
  const isAuthor = String(pull.user?.id ?? '') === comment.authorId;
  let canWrite = false;
  try {
    const permission = await gh.getUserRepositoryPermission(owner, name, comment.authorLogin, signal);
    canWrite = permission.userId === comment.authorId && (WRITE_PERMISSIONS.has(permission.permission) || WRITE_ROLES.has(permission.roleName));
  } catch { canWrite = false; }
  if (!isAuthor && !canWrite) return skip('requester-not-allowed');

  const rootId = data.kind === 'REVIEW' ? comment.inReplyToId ?? comment.id : null;
  const post = async (body: string) => {
    // Recheck before posting: the answer may have taken a while.
    const active = await prisma.repository.findFirst({ where: { id: repo.id, userId: repo.userId, isActive: true }, select: { id: true } });
    if (!active) return false;
    try { await ownerAccess(); } catch { return false; }
    if (!await deps.store.claim(chatKeys.posted(repo.id, data.kind, data.commentId), CHAT_IDEMPOTENCY_SECONDS)) return false;
    const result = rootId
      ? await gh.replyToReviewComment(owner, name, data.prNumber, Number(rootId), body, signal)
      : await gh.createIssueComment(owner, name, data.prNumber, body, signal);
    // A failed or unconfirmed post is not retried: a second reply is worse than none.
    if (!result.ok) console.warn('PR chat reply was not confirmed', { status: result.status, failure: result.failure });
    return result.ok;
  };
  const replyError = async (code: ChatErrorCode): Promise<ChatOutcome> =>
    await post(renderChatNotice(code)) ? { status: 'ERROR_REPLIED', reason: code } : skip(`reply-not-posted:${code}`);

  if (data.mode === 'LIMIT_NOTICE') {
    return await post(renderChatNotice('limit')) ? { status: 'NOTICE_POSTED', reason: 'limit' } : skip('notice-not-posted');
  }

  // 4. Repository policy pinned to the target branch, like reviews: a PR cannot enable chat for itself.
  let config: AiPrConfig;
  try { config = await deps.loadConfig(gh, owner, name, pull.base.sha); } catch { return replyError('config'); }
  if (config.chat?.enabled === false) return skip('repository-opted-out');

  // 5. The owner's provider and key, exactly as reviews use them.
  const vault = repo.user.vault;
  if (!vault) return replyError('no-ai-key');
  let apiKey: string;
  try { apiKey = await deps.decryptKey(vault, repo.userId); } catch { return replyError('ai-key'); }
  let model: ChatModel;
  try { model = deps.model(vault.provider, apiKey); } catch (error) { return replyError(chatErrorCode(normalizeAiError(vault.provider, error))); }

  // 6. Context: the finding behind this thread, the thread, the diff and nearby source.
  let finding: { finding: AiSuggestion; reviewedSha: string; analysisJobId: string; findingKey: string } | null = null;
  let findingUnavailable = false;
  if (rootId) {
    const delivery = await prisma.commentDelivery.findFirst({
      where: { repositoryId: repo.id, kind: 'INLINE', githubCommentId: rootId, state: 'DELIVERED' },
      include: { plan: { select: { analysisJobId: true, headSha: true, prNumber: true } } },
    });
    if (delivery?.findingKey && delivery.plan.prNumber === data.prNumber) {
      const job = await prisma.analysisJob.findFirst({ where: { id: delivery.plan.analysisJobId, repositoryId: repo.id }, select: { results: true } });
      const match = storedFindings(job?.results).find(f => findingIdentity(f) === delivery.findingKey);
      if (match) finding = { finding: match, reviewedSha: delivery.plan.headSha, analysisJobId: delivery.plan.analysisJobId, findingKey: delivery.findingKey };
      else findingUnavailable = true;
    }
  }
  if (trigger === 'THREAD_QUESTION' && !finding && !findingUnavailable) return skip('not-a-pullpilot-thread');

  const question = questionText(comment.body, handles);
  // The command must be in the requester's own prose, not in code or quotes they pasted.
  const feedbackAllowed = Boolean(finding) && canWrite && trigger === 'MENTION' && hasFeedbackCommand(stripQuotedAndCode(comment.body));

  let thread: ChatThreadEntry[] = [];
  if (rootId) {
    try {
      const entries = await gh.listReviewThread(owner, name, data.prNumber, rootId, 8, signal);
      thread = entries.filter((entry: PrChatComment) => entry.id !== comment.id && entry.id !== rootId).slice(-6).map(entry => ({
        // Only Pull Pilot's own account counts as Pull Pilot; anyone can paste the hidden reply marker.
        author: entry.authorId === postingId ? 'PULL_PILOT' as const : 'PERSON' as const,
        body: entry.body.replace(CHAT_REPLY_MARKER, '').trim(),
      }));
    } catch { thread = []; }
  }

  let diff: string | undefined;
  try {
    const raw = await gh.fetchDiff(owner, name, pull.base.sha, pull.head.sha);
    const filtered = DiffFilterService.filterDiff(raw, config).filteredDiff;
    const section = finding ? fileDiffSection(filtered, finding.finding.filePath) : filtered;
    if (section) diff = boundedBytes(section, finding ? MAX_FILE_DIFF_BYTES : MAX_PR_DIFF_BYTES);
  } catch { diff = undefined; }

  const assertActive = async () => {
    signal.throwIfAborted();
    const active = await prisma.repository.findFirst({ where: { id: repo.id, userId: repo.userId, isActive: true }, select: { id: true } });
    if (!active) throw new Error('Repository disconnected');
  };
  let source: { path: string; startLine: number; text: string } | null = null;
  if (finding && config.context.enabled) {
    try {
      const reader = await repositorySourceReader({ ignore: config.ignore, beforeRead: assertActive, signal,
        getTree: s => gh.getTree(owner, name, pull.head.sha, s), getFileContent: (path, s) => gh.getFileContent(owner, name, path, pull.head.sha, s) })();
      const content = await reader?.read(finding.finding.filePath);
      if (content) {
        const lines = content.split(/\r?\n/);
        const start = Math.max(1, finding.finding.lineNumber - SOURCE_RADIUS);
        const text = lines.slice(start - 1, finding.finding.lineNumber + SOURCE_RADIUS).join('\n');
        source = { path: finding.finding.filePath, startLine: start, text: text.slice(0, MAX_SOURCE_CHARS) };
      }
    } catch { source = null; }
  }

  let priorFindings: AiSuggestion[] = [];
  if (!finding) {
    const latest = await prisma.analysisJob.findFirst({
      where: { repositoryId: repo.id, eventType: 'PULL_REQUEST', referenceId: String(data.prNumber), status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' }, select: { results: true },
    });
    priorFindings = storedFindings(latest?.results);
  }

  let toolsAvailable = false;
  try { toolsAvailable = investigationEnabled(vault.provider) && config.context.enabled && model.supportsInvestigation(); }
  catch { toolsAvailable = false; }
  const investigation: InvestigationOptions | undefined = toolsAvailable ? {
    profile: CHAT_LOOP_PROFILE,
    execute: createReviewInvestigationTools({ github: gh, owner, repo: name, headSha: pull.head.sha, ignore: config.ignore,
      beforeRead: assertActive, preferredPaths: finding ? [finding.finding.filePath] : [] }),
    checkpoint: (_step, run) => run(),
    beforeTurn: assertActive,
  } : undefined;

  // 7. One bounded answer. Tool schemas and transcripts get the same reserve reviews use.
  let answer: ChatAnswer;
  try {
    const prompt = buildChatPrompt({
      question, requesterRole: isAuthor && canWrite ? 'PR_AUTHOR_AND_COLLABORATOR' : isAuthor ? 'PR_AUTHOR' : 'COLLABORATOR',
      feedbackAllowed, toolsAvailable, headSha: pull.head.sha, finding, findingUnavailable, thread,
      pullRequest: { title: pull.title ?? '', body: pull.body ?? '' }, diff, source, priorFindings,
    }, promptByteLimit(vault.provider) - (toolsAvailable ? 32 * 1024 : 0));
    const raw = await model.answerPrChat({ systemPrompt: prompt.systemPrompt, userPrompt: prompt.userPrompt, signal }, investigation);
    answer = parseChatAnswer(raw);
  } catch (error) {
    const safe = normalizeAiError(vault.provider, error);
    console.warn('PR chat answer failed', { reason: safe.reason, status: safe.status });
    return replyError(chatErrorCode(safe));
  }

  // 8. Feedback goes through the existing History-page feedback service, guarded by the requester's own words.
  const notes: string[] = [];
  let feedback: string | undefined;
  if (answer.intent === 'feedback') {
    if (!feedbackAllowed || !finding || !answer.rejectionReason) {
      feedback = 'NOT_ALLOWED';
      notes.push(!finding ? 'Feedback can only be recorded in the thread of a Pull Pilot finding.'
        : !canWrite ? 'Feedback was not recorded: only collaborators with write access can mark findings.'
          : 'Feedback was not recorded: mention @pullpilot and say the finding is wrong or not useful.');
    } else {
      feedback = await recordChatFeedback({ repositoryId: repo.id, ownerUserId: repo.userId, analysisJobId: finding.analysisJobId,
        findingKey: finding.findingKey, reason: answer.rejectionReason, requesterLogin: comment.authorLogin, prNumber: data.prNumber });
      notes.push(feedback === 'UNAVAILABLE'
        ? 'Feedback could not be recorded for this finding (it may be unconfirmed, superseded or past retention). You can still mark it on the History page.'
        : `Recorded as feedback: ${rejectionLabel(answer.rejectionReason)}. Later reviews use it when feedback learning is on for this repository.`);
    }
  }
  if (!toolsAvailable && answer.intent === 'recheck') notes.push('Re-checked against the diff and nearby source only; read-only repository search is not enabled for this deployment or repository.');

  const body = renderChatReply({ answer, notes, finding: finding?.finding ?? null });
  if (!await post(body)) return skip('reply-not-posted');
  return { status: 'ANSWERED', intent: answer.intent, ...(feedback ? { feedback } : {}), toolsUsed: toolsAvailable };
}
