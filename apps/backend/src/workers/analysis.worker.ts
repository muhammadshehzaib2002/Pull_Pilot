import { Worker, Job, UnrecoverableError, DelayedError } from 'bullmq';
import { redisConnection } from '../config/redis';
import prisma from '../config/prisma';
import { EncryptionService } from '../services/encryption.service';
import { GitHubAppService } from '../services/github-app.service';
import { AiProviderFactory } from '../services/ai/ai-factory';
import { SocketService } from '../config/socket';
import { ConfigService } from '../services/config.service';
import { RulesService } from '../services/rules.service';
import { boundScanInput, INCOMPLETE_SCAN } from '../services/security/scan-input';
import { runSecurityProbes, countByProbe } from '../services/security/run-probes';
import { OsvClient } from '../services/security/osv-client';
import { fetchChangedFileContents } from '../services/changed-files.service';
import { assessRisk, assessExplainableRisk } from '../services/security/risk-engine';
import { DiffFilterService } from '../services/diff-filter.service';
import { buildReviewContext } from '../services/context-builder';
import type { ReviewContext } from '../services/ai/context-prompt';
import { sortBySeverity } from '../services/ai/finding-taxonomy';
import { deduplicate } from '../services/ai/finding-dedup.service';
import { baselineBehavioral } from '../services/behavioral/contracts';
import { runTestGapAnalysis } from '../services/test-gap/test-gap.service';
import type { TestGapReport } from '../services/test-gap/test-gap-types';
import { prepareReviewDelivery, loadReviewDelivery, deliverReviewPlan, DeliveryPendingError } from '../services/comment-delivery.service';
import type { GitHubService } from '../services/github.service';
import { reviewBackoff, githubRateLimitRetryAt } from '../services/review-backoff';
import { REVIEW_DELIVERY_SETTLED_STATES, needsLocationSummary } from '../services/comment-delivery-report';
import { recordJobFindings } from '../services/historical/occurrence.service';
import { RISK_ALGORITHM_VERSION } from '../services/analytics/facts';
import { retrieveFeedbackAdaptation, adaptationAttribution } from '../services/feedback-loop/adaptation.service';
import { retrieveHistoricalMemory, type HistoricalReviewContext } from '../services/historical/review-memory.service';
import { retrievePrFeedbackContext, combineFeedbackContext, type PrFeedbackContext } from '../services/pr-feedback/context';
import { prFeedbackEnabled } from '../services/pr-feedback/settings';
import {
  renderFindingListItem,
  severityTally,
} from '../services/ai/finding-format';
import { escapeText } from '@aipr/review-markdown';
import { PermanentJobError, isPermanentJobError } from '../errors/permanent-job.error';
import { RepositoryAccessError } from '../errors/repository-access.error';
import { revokeRepositoryAccess } from '../services/repository-access.service';
import { advanceReview, markReviewTerminal, wasSuperseded, isTerminalStatus, persistReviewFailure } from './job-state';
import { ANALYSIS_QUEUE_NAME, REVIEW_TIMEOUT_MS, CLAUDE_MODEL, GROK_MODEL, GROQ_MODEL, DEEPSEEK_MODEL, OLLAMA_MODEL } from '../utils/constants';
import { IN_PROGRESS_REVIEW_STATUSES } from './job-state';
import { settleFailedQueueJob } from './review-recovery';
import { bindFindingAnchors } from '../services/ai/review-anchors';
import { AiRequestError, assertReviewSize, MAX_AI_FINDINGS } from '../services/ai/ai-request-policy';
import type { AiProvider } from '@prisma/client';
import type { BaseAiProvider, AiSuggestion } from '../services/ai/providers/base.provider';
import type { FrozenReview } from '../services/comment-delivery.service';
import { loadReviewCheckpoint, saveReviewCheckpoint, runPaidReviewStep } from '../services/review-checkpoint.service';
import { planReviewGroups, type ReviewGroupPlan, type ReviewCoverage } from '../services/review-groups';
import { runGroupedReview } from '../services/grouped-review.service';
import { createReviewInvestigationTools, repositorySourceReader } from '../services/review-investigation-tools';
import { lookupDefinitions } from '../services/ai/definition-lookup';
import { investigationEnabled } from '../services/ai/investigation-types';
import { findingVerificationEnabled, missingCodeCheckEnabled, possibleFindingsEnabled } from '../services/ai/finding-verification';
import { additionalReviewEnabled } from '../services/ai/additional-review';
import { resolveGroupRules } from '../services/review-rules/planner';
import { applyClassification, classifyConventions, ruleDiscoveryEnabled, type DiscoveredRule, type DiscoveryReceipt } from '../services/rule-discovery';
import { discoverRepositoryRules } from '../services/rule-discovery/github-source';
import { RepositoryContextCache } from '../services/repository-context-cache.service';
import { ruleReceipt, type ResolvedRules, type RuleReceipt } from '../services/review-rules/resolver';
import { resolveLintersConfig } from '../services/config.service';
import { runLinters, disabledCoverage } from '../services/linters/run-linters';
import { LINTER_TOOLS } from '../services/linters/registry';
import { isLinterCandidatePath } from '../services/linters/select';
import { lintersEnabled, linterBudgetMs, createLinterExecutor } from '../services/linters/settings';
import { applyLinterSeverityPolicy, foldLinterFindings } from '../services/linters/merge';
import { linterSummaryLine } from '../services/linters/summary';
import type { LinterScanOutcome } from '../services/linters/types';

type AnalysisSnapshot = {
  rawSuggestions: AiSuggestion[];
  /** Findings the second check could not decide; shown as "worth a look" only. */
  possibleSuggestions?: AiSuggestion[];
  reviewCoverage?: ReviewCoverage;
  reviewRules?: RuleReceipt[];
  repoConfig: Awaited<ReturnType<typeof ConfigService.fetchRepoConfig>>;
  ruleEvaluation: ReturnType<typeof RulesService.evaluateRules>;
  securityScan: Awaited<ReturnType<typeof runSecurityProbes>>;
  /** Absent in plans saved before linters existed: those reviews keep running without them. */
  linterScan?: LinterScanOutcome;
  context?: Pick<ReviewContext, 'discovery' | 'incomplete' | 'treeTruncated' | 'droppedPaths'>;
  feedbackAdaptation: Awaited<ReturnType<typeof retrieveFeedbackAdaptation>>;
  /** Opt-in PR feedback statistics; absent on plans saved before this existed. */
  prFeedback?: PrFeedbackContext | null;
  historicalMemory: HistoricalReviewContext | null;
  filteredDiff: string;
  ignoredFiles: string[];
  includedFiles: string[];
  provider: AiProvider;
  models: Record<string, string>;
  dbRules: { id: string; updatedAt: Date | string }[];
};
type GroupedReviewPlan = Omit<AnalysisSnapshot, 'rawSuggestions' | 'reviewCoverage'> & {
  investigationEnabled?: boolean;
  findingVerificationEnabled?: boolean;
  possibleFindingsEnabled?: boolean;
  additionalReviewEnabled?: boolean;
  missingCodeCheckEnabled?: boolean;
  lintersEnabled?: boolean;
  groupPlan: ReviewGroupPlan;
  reviewContext?: ReviewContext;
  promptGuidelines: string[];
  resolvedRules?: Record<string, ResolvedRules>;
  discoveredRules?: DiscoveredRule[];
  ruleDiscovery?: DiscoveryReceipt;
};
const reviewModels = () => ({ openai: process.env.OPENAI_MODEL || 'gpt-4o', claude: CLAUDE_MODEL, grok: GROK_MODEL,
  groq: GROQ_MODEL, deepseek: DEEPSEEK_MODEL, ollama: OLLAMA_MODEL,
  gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash' });
type CompletedAnalysis = { artifact: FrozenReview; summaryBase: string; reviewedDiff: string };
/** Keeps the "worth a look" section of a summary comment short. */
const MAX_POSSIBLE_FINDINGS = 20;

export const analysisWorker = new Worker(
  ANALYSIS_QUEUE_NAME,
  async (job: Job, token?: string) => {
    console.log(`\n⚙️  WORKER: Awakening for Job ${job.id}...`);

    const {
      jobId,
      repositoryId,
      userId,
      fullName,
      eventType,
      referenceId,
      payloadSnapshot,
    } = job.data;

    const [owner, repo] = fullName.split('/');

    /**
     * Set when this attempt is abandoned — by the deadline below, or by someone
     * cancelling the review while a provider call is still outstanding. Read at
     * step boundaries so an abandoned review never goes on to post comments onto
     * a PR the user cancelled or a review already written off as timed out.
     */
    let superseded = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;

    /**
     * Cancels any in-flight provider request once the attempt is abandoned. A
     * Node-side abort makes the SDK close the socket instead of waiting for its
     * own timeout to expire.
     */
    const abort = new AbortController();

    /**
     * Awaits `p` but rejects as soon as the attempt is abandoned, so the worker
     * slot is released even when the underlying operation ignores the abort
     * signal — otherwise one hung request would occupy one of the five slots
     * forever and starve every other review.
     */
    const guard = <T>(p: Promise<T>): Promise<T> => {
      if (abort.signal.aborted) {
        return Promise.reject(new UnrecoverableError('Review was abandoned before this call ran.'));
      }
      let onAbort: () => void;
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(new UnrecoverableError('Review was cancelled or timed out mid-flight; abandoning.'));
        abort.signal.addEventListener(
          'abort',
          onAbort,
          { once: true },
        );
      });
      // If `p` wins the race, the abort promise can still reject later; make sure
      // that never surfaces as an unhandled rejection.
      aborted.catch(() => {});
      return Promise.race([p, aborted]).finally(() => abort.signal.removeEventListener('abort', onAbort));
    };

    /**
     * Abandons this attempt if the review was cancelled or timed out.
     *
     * Checks the in-process flag first so the overwhelmingly common case costs
     * nothing, then the persisted status so a cancellation issued by another
     * process is still noticed. Throws UnrecoverableError: the reason the
     * attempt was dropped is not something a retry could resolve.
     */
    const assertNotSuperseded = async (): Promise<void> => {
      if (!superseded && !(await wasSuperseded(jobId))) return;
      superseded = true;
      throw new UnrecoverableError(
        'Review was cancelled or timed out before this attempt finished; abandoning without posting.',
      );
    };

    // Leave room after the last AI group for test gaps, check writes and posting.
    const groupDeadlineAt = Date.now() + REVIEW_TIMEOUT_MS - Math.min(90_000, Math.floor(REVIEW_TIMEOUT_MS / 4));
    const deadline = setTimeout(() => {
      superseded = true;
      abort.abort();
      console.error(
        `⏱️  REVIEW TIMED OUT after ${REVIEW_TIMEOUT_MS}ms: ${jobId} (${fullName} ${eventType} ${referenceId}). Marking TIMEOUT and abandoning this attempt.`,
      );
      // Best-effort: the pipeline may be blocked on a promise that will not settle
      // soon, and a failure to record the timeout must not take the worker with it.
      void markReviewTerminal(
        jobId,
        userId,
        'TIMEOUT',
        `⏱️ Review timed out after ${Math.round(REVIEW_TIMEOUT_MS / 1000)}s and was abandoned.`,
        { reason: 'review-timeout', error: `Exceeded the ${REVIEW_TIMEOUT_MS}ms review budget.` },
      ).catch((err) => {
        console.error(`Could not persist TIMEOUT for ${jobId}:`, err);
      });
    }, REVIEW_TIMEOUT_MS);

    let verifyPostingAccess: (() => Promise<void>) | undefined;
    const finishDelivery = async (plan: NonNullable<Awaited<ReturnType<typeof loadReviewDelivery>>>, service?: GitHubService) => {
      if (service && verifyPostingAccess) await verifyPostingAccess();
      const { artifact } = await guard(deliverReviewPlan(plan, service, abort.signal));
      await assertNotSuperseded();
      await recordJobFindings(jobId, repositoryId, artifact.suggestions, JSON.parse(JSON.stringify(artifact)));
      const partial = artifact.commentFailures?.length > 0;
      SocketService.emitStatus(userId, jobId, partial ? 'Review completed with partial comment delivery. See delivery details.' : 'Review and comment delivery completed.', 'COMPLETED', { suggestions: artifact.suggestions });
      return { status: 'success', findingCount: artifact.suggestions.length };
    };

    const finishAnalysis = async ({ artifact, summaryBase, reviewedDiff }: CompletedAnalysis, ghService: GitHubService) => {
      await assertNotSuperseded();
      if (artifact.ruleChecks.length) await guard(prisma.ruleCheck.createMany({
        data: artifact.ruleChecks.map((check: any) => ({ analysisJobId: jobId, ruleId: check.ruleId,
          ruleName: check.ruleName, status: check.status, violationCount: check.violationCount })), skipDuplicates: true,
      }));
      if (artifact.securityChecks.length) await guard(prisma.securityCheck.createMany({
        data: artifact.securityChecks.map((check: any) => ({ analysisJobId: jobId, probe: check.probe,
          ruleKey: check.ruleKey, ruleName: check.ruleName, status: check.status,
          findingCount: check.findingCount, detail: check.detail ?? null })), skipDuplicates: true,
      }));
      await assertNotSuperseded();
      if (eventType === 'PULL_REQUEST') {
        const plan = await guard(prepareReviewDelivery({ jobId, repositoryId, userId,
          headSha: payloadSnapshot.headSha, baseSha: payloadSnapshot.baseSha, fullName,
          prNumber: Number(referenceId), expectedAuthorId: await guard(ghService.getPostingAuthorId(abort.signal)),
          artifact, summaryBase, reviewedDiff }));
        return await finishDelivery(plan, ghService);
      }
      await recordJobFindings(jobId, repositoryId, artifact.suggestions, JSON.parse(JSON.stringify(artifact)));
      SocketService.emitStatus(userId, jobId, '✅ All Analysis Finalized. Results fully loaded.', 'COMPLETED', { suggestions: artifact.suggestions });
      return { status: 'success', findingCount: artifact.suggestions.length };
    };

    try {
      // Resume saved delivery before requiring an AI key or invoking a provider.
      const persisted = await prisma.analysisJob.findUnique({ where: { id: jobId },
        include: { repository: { include: { installation: true, user: { select: { githubId: true } } } } } });
      if (!persisted || persisted.repository.userId !== userId || persisted.repositoryId !== repositoryId) {
        throw new UnrecoverableError('Review or repository unavailable');
      }
      if (isTerminalStatus(persisted.status)) return { status: 'already-terminal' };
      if (!persisted.repository.isActive) {
        await markReviewTerminal(jobId, userId, 'CANCELLED', 'Review or repository unavailable: repository disconnected.', { reason: 'repository-disconnected' });
        throw new UnrecoverableError('Review or repository unavailable');
      }
      let heartbeating = false;
      heartbeat = setInterval(() => {
        if (heartbeating) return;
        heartbeating = true;
        void prisma.analysisJob.updateMany({ where: { id: jobId, repositoryId,
          repository: { userId, isActive: true }, status: { in: [...IN_PROGRESS_REVIEW_STATUSES] } },
          data: { lastHeartbeatAt: new Date(), queueJobId: String(job.id) } })
          .catch(() => { console.warn('Review heartbeat unavailable; recovery will recheck'); })
          .finally(() => { heartbeating = false; });
      }, 30_000);
      heartbeat.unref();
      if (persisted.eventType === 'PULL_REQUEST' && persisted.deliveryVersion !== 1) {
        await markReviewTerminal(jobId, userId, 'SKIPPED', 'Legacy review delivery is untracked; start a new review.', { reason: 'legacy-delivery-untracked' });
        throw new UnrecoverableError('Legacy review delivery is untracked');
      }
      // Reauthorize old queued jobs and saved delivery plans before reading code,
      // calling AI, or posting comments. Queue installation fields are not proof.
      if (persisted.repository.installation && persisted.repository.installation.userId !== userId) {
        throw new PermanentJobError('repository-access-denied', 'Repository access was revoked.');
      }
      const authorizedGitHub = await guard(GitHubAppService.getInstallationService(
        persisted.repository.installation?.githubInstallationId.toString(),
      ));
      if (fullName !== persisted.repository.fullName) {
        throw new PermanentJobError('repository-access-denied', 'Review repository identity changed.');
      }
      verifyPostingAccess = async () => {
        try {
          const [repositoryOwner, repositoryName] = persisted.repository.fullName.split('/');
          await guard(authorizedGitHub.getRepoForUser(repositoryOwner, repositoryName, persisted.repository.user.githubId, {
            expectedRepoId: persisted.repository.githubRepoId.toString(),
            requireMembership: persisted.repository.isPrivate,
            requireWrite: true,
            signal: abort.signal,
          }));
        } catch (error) {
          if (error instanceof RepositoryAccessError && error.status === 403) {
            try { await revokeRepositoryAccess(repositoryId, userId); }
            catch { console.warn('Repository access was denied; connection cleanup will be retried.'); }
            throw new PermanentJobError('repository-access-denied', error.message);
          }
          throw error;
        }
      };
      await verifyPostingAccess();
      const savedPlan = await loadReviewDelivery(jobId);
      if (savedPlan) {
        const finished = savedPlan.deliveries?.every(r => (REVIEW_DELIVERY_SETTLED_STATES as readonly string[]).includes(r.state)) && !needsLocationSummary(savedPlan.deliveries);
        const service = finished ? undefined : authorizedGitHub;
        return await finishDelivery(savedPlan, service);
      }
      const savedArtifact = await loadReviewCheckpoint<CompletedAnalysis>(jobId, 'ARTIFACT');
      if (savedArtifact) return await finishAnalysis(savedArtifact.value, authorizedGitHub);
      const ghService = authorizedGitHub;
      const { baseSha, headSha } = payloadSnapshot;
      let aiDriver: BaseAiProvider | undefined;
      let analysis = (await loadReviewCheckpoint<AnalysisSnapshot>(jobId, 'REVIEW'))?.value;
      if (!analysis) {
        let frozenPlan = (await loadReviewCheckpoint<GroupedReviewPlan>(jobId, 'REVIEW_PLAN'))?.value;
        if (!frozenPlan) {
          // 1. Enter the pipeline. Every step below advances the phase rather than
          //    re-asserting RUNNING, so the dashboard reflects real progress.
          await advanceReview(jobId, userId, 'FETCHING', '🚀 Worker Active: Analysis Cycle Commenced');

          // 2. Fetch User associated with Repository & retrieve their SECURE KEY
          const dbRepo = await prisma.repository.findUnique({
            where: { id: repositoryId },
            include: { user: { include: { vault: true } }, installation: true },
          });

          if (!dbRepo || !dbRepo.user.vault) {
            // Retrying cannot help: the user must save a key first. See errors/permanent-job.error.ts.
            throw new PermanentJobError(
              'missing-api-key',
              'No AI API key found in your vault. Please go to API Key Vault (/vault) and save your API key first.',
            );
          }

          const vault = dbRepo.user.vault;
          console.log(`🔑 Vault Detected: Using user preference [${vault.provider}] engine.`);
          SocketService.emitStatus(userId, jobId, `🔐 Unlocking Security Vault [Provider: ${vault.provider}]`, 'FETCHING');

          // 3. DECRYPT THE KEY IN RAM TEMPORARILY
          const rawApiKey = await EncryptionService.decryptVaultKey(vault, userId);

          // 5. FETCH REPO CONFIGURATION (.aipr.yml)
          // A PR must not weaken its own review policy through config changes.
          // Pin its settings to the target branch commit; pushes use committed settings.
          const configRef = eventType === 'PULL_REQUEST' ? baseSha : headSha;
          SocketService.emitStatus(userId, jobId, `⚙️ Inspecting repository rules (.aipr.yml)`, 'FETCHING');
          const repoConfig = await guard(ConfigService.fetchRepoConfig(ghService, owner, repo, configRef));

          // 5b. LOAD DB-STORED ENGINEERING RULES (dashboard-managed). These merge
          //     with the .aipr.yml guidelines below: one combined prompt block for
          //     the model, plus a deterministic pass that runs regardless of what
          //     the model chooses to report.
          const dbRules = await guard(
            prisma.repositoryRule.findMany({
              where: { repositoryId, enabled: true },
              orderBy: { createdAt: 'asc' },
            }),
          );

          // 6. FETCH & FILTER RAW DIFF STREAM
          SocketService.emitStatus(userId, jobId, `📡 Fetching & Filtering Diff Stream`, 'FETCHING');
          const rawDiff = await guard(ghService.fetchDiff(owner, repo, baseSha, headSha));

          // Reject the complete change before scanner truncation or paid AI calls.
          // Filtering/ignoring files cannot bypass this cost/admission boundary.
          assertReviewSize(rawDiff);

          await assertNotSuperseded();

          if (!rawDiff || rawDiff.length < 5) {
            console.log(`💨 Diff empty or too small. Finishing early.`);
            await recordJobFindings(jobId, repositoryId, [], { suggestions: [] });
            return { status: 'success', findingCount: 0 };
          }

          // Filter out files specified in .aipr.yml ignore list
          const reviewInput = boundScanInput(rawDiff);
          if (!reviewInput.diff.trim()) {
            throw new PermanentJobError('scan-input-limits', 'Review input exceeded safety limits. Split this change into smaller reviews.');
          }
          // Scanner limits may replace long lines with placeholders. The AI and
          // coverage plan must retain the original admitted file diffs.
          const { filteredDiff, ignoredFiles, includedFiles } = DiffFilterService.filterDiff(rawDiff, repoConfig);

          if (ignoredFiles.length > 0) {
            console.log(`🛡️ Ignored ${ignoredFiles.length} files matching .aipr.yml patterns: ${ignoredFiles.join(', ')}`);
          }

          if (!filteredDiff || filteredDiff.trim().length < 5) {
            if (reviewInput.incomplete) throw new PermanentJobError('scan-input-limits', 'Review input exceeded safety limits; omitted content was not reviewed.');
            console.log(`💨 Diff empty after applying .aipr.yml ignore filters. Finishing early.`);
            SocketService.emitStatus(userId, jobId, `💨 All changed files matched ignore rules. No audit required.`, 'COMPLETED');
            await recordJobFindings(jobId, repositoryId, [], { suggestions: [], ignoredFiles, includedFiles,
              reviewCoverage: { version: 1, status: 'COMPLETE', totalGroups: 0, completedGroups: 0,
                files: ignoredFiles.map(path => ({ path, status: 'SKIPPED', reason: 'IGNORE_RULE' })) } });
            return { status: 'success', findingCount: 0 };
          }

          // 6b. DETERMINISTIC RULE ENGINE. Runs on the filtered diff — ignored
          //     files are never scanned — before the model is called, so rule
          //     violations exist even if the provider later fails or simply fails
          //     to notice them. LLM-only rules yield SKIPPED check records.
          const ruleEvaluation = RulesService.evaluateRules(dbRules, filteredDiff);
          if (reviewInput.incomplete) for (const check of ruleEvaluation.checks) check.status = 'SKIPPED';
          if (ruleEvaluation.checks.length > 0) {
            const failed = ruleEvaluation.checks.filter((c) => c.status === 'FAIL').length;
            console.log(
              `📏 Repository rules: ${ruleEvaluation.checks.length} checked, ${failed} failed, ${ruleEvaluation.violations.length} violation(s).`,
            );
            SocketService.emitStatus(
              userId,
              jobId,
              `📏 ${ruleEvaluation.checks.length} repository rule(s) checked — ${failed} failed`,
              'ANALYZING',
            );
          }

          // .aipr.yml guidelines first, then dashboard rules; the provider injects
          // the combined list as "ADDITIONAL USER RULES TO ENFORCE".
          const promptGuidelines = RulesService.mergeGuidelines(repoConfig.guidelines, dbRules);

          // 6c. DETERMINISTIC SECURITY PROBES. SAST + hardcoded-secrets +
          //     known-vulnerable-dependencies, all run on the filtered diff before
          //     the model is called. Findings bypass min_severity exactly like rule
          //     violations: a deterministic scanner must not be silently optional
          //     behind a repo-wide threshold. Each probe writes a PASS/FAIL row.
          //
          //     The dependency probe consults the live OSV.dev advisory database
          //     (falling back to the bundled offline registry if unreachable), and
          //     when enabled the extra Semgrep SAST pass runs over the full content
          //     of the changed files — fetched here because a diff carries only
          //     hunks.
          let semgrepFiles: Map<string, string> | undefined;
          if (repoConfig.security.enabled && repoConfig.security.semgrep) {
            SocketService.emitStatus(userId, jobId, `🔬 Gathering changed files for Semgrep`, 'FETCHING');
            semgrepFiles = await guard(
              fetchChangedFileContents(ghService, owner, repo, headSha, includedFiles),
            );
          }

          const securityScan = await guard(
            runSecurityProbes(repoConfig.security, filteredDiff, {
              signal: abort.signal,
              osv: repoConfig.security.osv ? new OsvClient() : undefined,
              dependencyDiff: reviewInput.diff,
              ...(reviewInput.incomplete ? { inputDetail: INCOMPLETE_SCAN } : {}),
              semgrep: semgrepFiles && semgrepFiles.size > 0 ? { files: semgrepFiles } : undefined,
            }),
          );
          const probeTallies = countByProbe(securityScan.findings);
          if (securityScan.checks.length > 0) {
            const failed = securityScan.checks.filter((c) => c.status === 'FAIL').length;
            console.log(
              `🛡️ Security probes: ${securityScan.checks.length} checked, ${failed} failed, ${securityScan.findings.length} finding(s) — ` +
                `SAST ${probeTallies.SAST} · secrets ${probeTallies.SECRETS} · dependencies ${probeTallies.DEPENDENCIES}.`,
            );
            SocketService.emitStatus(
              userId,
              jobId,
              `🛡️ Security probes: ${securityScan.findings.length} finding(s) — SAST ${probeTallies.SAST} · secrets ${probeTallies.SECRETS} · dependencies ${probeTallies.DEPENDENCIES}`,
              'ANALYZING',
            );
          }

          // 6c'. LINTERS AND SAST TOOLS (docs/linters.md). Only tools whose file
          //      types appear in the change run, over the changed files read at the
          //      head commit, in the isolated runner when LINTER_RUNNER_URL is set.
          //      Results are frozen into the plan below, so a retry never reruns them
          //      and plans saved before this existed keep their original behaviour.
          const lintersOn = lintersEnabled();
          let linterScan: LinterScanOutcome;
          const lintersConfig = resolveLintersConfig(repoConfig);
          if (!lintersOn) linterScan = disabledCoverage('OPERATOR');
          else if (!lintersConfig.enabled) linterScan = disabledCoverage('REPOSITORY');
          else {
            const candidates = includedFiles.filter(path => isLinterCandidatePath(LINTER_TOOLS, path));
            SocketService.emitStatus(userId, jobId, `🧹 Running linters and SAST tools`, 'ANALYZING');
            const lintFiles = candidates.length
              ? await guard(fetchChangedFileContents(ghService, owner, repo, headSha, candidates, () => true))
              : new Map<string, string>();
            linterScan = await guard(runLinters({ files: lintFiles, diff: filteredDiff, config: lintersConfig,
              executor: createLinterExecutor(), budgetMs: linterBudgetMs(), signal: abort.signal }));
            const ranTools = linterScan.coverage.tools.filter(tool => tool.status === 'RAN').length;
            console.log(`🧹 Linters: ${ranTools}/${linterScan.coverage.tools.length} applicable tool(s) ran, ${linterScan.findings.length} finding(s) on changed lines.`);
          }
          await assertNotSuperseded();

          // 7. ENGAGE AI ENGINE VIA FACTORY
          console.log(`🧠 Contacting ${vault.provider} for Analysis Strategy...`);

          // Context is gathered after filtering so ignored files are never read,
          // and after assertNotSuperseded() so an abandoned job stops early.
          let context: ReviewContext | undefined;
          if (repoConfig.context.enabled) {
            SocketService.emitStatus(userId, jobId, `🔎 Reading surrounding code for context`, 'FETCHING');
            context = await guard(buildReviewContext({
              ghService,
              owner,
              repo,
              repositoryId: dbRepo.id,
              headSha,
              changedPaths: includedFiles,
              diff: filteredDiff,
              config: repoConfig.context,
              ignore: repoConfig.ignore,
              signal: abort.signal,
            }));
            await assertNotSuperseded();

            if (context) {
              console.log(`🔎 Context: ${context.files.length} file(s), ${context.files.reduce((n, f) => n + f.content.length, 0)} chars`);
            } else {
              console.log(`🔎 Context: unavailable, reviewing diff only`);
            }
          }

          await advanceReview(jobId, userId, 'ANALYZING', `🧠 AI Dispatching to ${vault.provider} Models`);

          // 6d. OPT-IN HISTORICAL REVIEW MEMORY (Phase 8).
          //     Retrieves bounded cross-PR historical patterns for the repo.
          //     Safety boundaries: guidance only, never suppresses security checks.
          const feedbackAdaptation = await guard(retrieveFeedbackAdaptation(dbRepo.id));
          // Invalid REVIEW_PR_FEEDBACK_ENABLED fails here like the other REVIEW_*_ENABLED settings.
          const prFeedback = prFeedbackEnabled() ? await guard(retrievePrFeedbackContext(dbRepo.id, repoConfig)) : null;
          let historicalMemory: HistoricalReviewContext | null = null;
          try {
            historicalMemory = await guard(retrieveHistoricalMemory(dbRepo.id, includedFiles));
            if (historicalMemory?.patterns.length) {
              console.log(
                `📜 [Phase8] Supplied ${historicalMemory.patterns.length} historical pattern(s) to review prompt (IDs: ${historicalMemory.suppliedPatternIds.join(', ')}).`,
              );
            }
          } catch (memErr) {
            console.warn('⚠️ [Phase8] Historical memory retrieval error (proceeding without memory):', memErr);
          }

          // 6e. LEARNED PROJECT CONVENTIONS (opt-in per deployment). Read at the policy
          //     commit, so a PR cannot rewrite the docs or history it is judged by.
          let discovery: { rules: DiscoveredRule[]; receipt: DiscoveryReceipt } | undefined;
          if (ruleDiscoveryEnabled(repoConfig, 'hosted')) {
            SocketService.emitStatus(userId, jobId, `📚 Learning project conventions`, 'ANALYZING');
            discovery = await guard(discoverRepositoryRules({ github: ghService, owner, repo, sha: configRef,
              repositoryId, cache: new RepositoryContextCache(), signal: abort.signal })).catch(error => {
              if (abort.signal.aborted) throw error;
              console.warn('⚠️ Convention discovery failed (reviewing without it):', (error as Error).message);
              return undefined;
            });
            // One small paid call drops doc lines about how people work; saved, so a retry never pays again.
            const learned = discovery;
            if (learned?.rules.some(rule => rule.source === 'INSTRUCTIONS')) {
              const classification = await guard(runPaidReviewStep(jobId, 'RULE_CLASSIFICATION', () => classifyConventions(learned.rules,
                (lines, signal) => AiProviderFactory.getProvider(vault.provider, rawApiKey).classifyConventionLines(lines, { signal }), abort.signal)))
                .catch(error => { if (abort.signal.aborted) throw error; return undefined; });
              if (classification) discovery = applyClassification(learned, classification);
            }
            if (discovery) console.log(`📚 Learned ${discovery.rules.length} project convention(s)${discovery.receipt.incomplete ? ' (partial)' : ''}${discovery.receipt.classification?.removed ? `, ${discovery.receipt.classification.removed} process note(s) dropped` : ''}.`);
          }

          const groupPlan = planReviewGroups(filteredDiff, ignoredFiles, context);
          const resolvedRules = resolveGroupRules(groupPlan, repoConfig, dbRules, repositoryId);
          frozenPlan = await guard(runPaidReviewStep(jobId, 'REVIEW_PLAN', async () => ({
            groupPlan, resolvedRules, reviewRules: Object.values(resolvedRules).map(ruleReceipt),
            ...(discovery ? { discoveredRules: discovery.rules, ruleDiscovery: discovery.receipt } : {}),
            reviewContext: context, promptGuidelines,
            repoConfig, ruleEvaluation, securityScan, linterScan, lintersEnabled: lintersOn, feedbackAdaptation, prFeedback, historicalMemory,
            context: context ? { discovery: context.discovery, incomplete: context.incomplete,
              treeTruncated: context.treeTruncated, droppedPaths: context.droppedPaths } : undefined,
            filteredDiff, ignoredFiles, includedFiles, provider: vault.provider,
            // On by default; tools read only at an exact commit, so any other ref keeps the single-pass review.
            investigationEnabled: investigationEnabled(vault.provider) && repoConfig.context.enabled && /^[a-f0-9]{40}$/i.test(headSha),
            findingVerificationEnabled: findingVerificationEnabled(),
            possibleFindingsEnabled: possibleFindingsEnabled(),
            additionalReviewEnabled: additionalReviewEnabled(),
            missingCodeCheckEnabled: missingCodeCheckEnabled(),
            models: reviewModels(),
            dbRules: dbRules.map(r => ({ id: r.id, updatedAt: r.updatedAt })),
          })));
          if (vault.provider !== frozenPlan.provider) {
            throw new PermanentJobError('review-provider-changed', 'The saved review provider changed. Start a new review.');
          }
          aiDriver = AiProviderFactory.getProvider(vault.provider, rawApiKey);
        }
        // Definitions for the verifier's missing-code check, read at the reviewed commit with the investigation path rules.
        const lookupForPlan = (plan: GroupedReviewPlan) => {
          const reader = repositorySourceReader({ ignore: plan.repoConfig.ignore, preferredPaths: plan.includedFiles, signal: abort.signal,
            beforeRead: async () => {
              await assertNotSuperseded();
              const current = await guard(prisma.repository.findUnique({ where: { id: repositoryId }, select: { userId: true, isActive: true } }));
              if (!current?.isActive || current.userId !== userId) throw new PermanentJobError('repository-access-revoked', 'Repository access changed during review. Start a new review after reconnecting.');
            },
            getTree: signal => ghService.getTree(owner, repo, headSha, signal),
            getFileContent: (path, signal) => ghService.getFileContent(owner, repo, path, headSha, signal) });
          return async (symbols: Parameters<typeof lookupDefinitions>[0]) => {
            const source = await reader();
            return source ? lookupDefinitions(symbols, source) : [];
          };
        };
        const grouped = await guard(runGroupedReview({
          jobId, plan: frozenPlan.groupPlan, rules: frozenPlan.promptGuidelines, resolvedRules: frozenPlan.resolvedRules,
          discoveredRules: frozenPlan.discoveredRules,
          // A saved group never requires a key. Unlock only inside a new dispatch.
          provider: { analyzeCode: async (diff, rules, context, options) => {
            if (!aiDriver) {
              const current = await guard(prisma.repository.findUnique({ where: { id: repositoryId },
                include: { user: { include: { vault: true } } } }));
              const vault = current?.user.vault;
              if (!vault || vault.provider !== frozenPlan.provider) {
                throw new PermanentJobError('review-provider-changed', 'The saved review provider is unavailable or changed. Restore it or start a new review.');
              }
              const modelKey = frozenPlan.provider.toLowerCase() as keyof ReturnType<typeof reviewModels>;
              if (frozenPlan.models[modelKey] !== reviewModels()[modelKey]) {
                throw new PermanentJobError('review-model-changed', 'The configured model changed during this review. Start a new review.');
              }
              aiDriver = AiProviderFactory.getProvider(vault.provider, await EncryptionService.decryptVaultKey(vault, userId));
            }
            return aiDriver.analyzeCode(diff, rules, context, options);
          } },
          context: frozenPlan.reviewContext,
          ...(frozenPlan.investigationEnabled ? {
            investigationForGroup: (groupId: string) => {
              const checkAccess = async () => {
                await assertNotSuperseded();
                const current = await guard(prisma.repository.findUnique({ where: { id: repositoryId }, select: { userId: true, isActive: true } }));
                if (!current?.isActive || current.userId !== userId) throw new PermanentJobError('repository-access-revoked', 'Repository access changed during investigation. Start a new review after reconnecting.');
              };
              return {
                execute: createReviewInvestigationTools({ github: ghService, owner, repo, headSha,
                    ignore: frozenPlan.repoConfig.ignore, beforeRead: checkAccess,
                    preferredPaths: frozenPlan.groupPlan.groups.find(group => group.id === groupId)?.paths ?? [] }),
                checkpoint: <T>(step: string, run: () => Promise<T>) =>
                  runPaidReviewStep(jobId, `INVESTIGATION:${groupId}:${step}`, run),
                beforeTurn: checkAccess,
              };
            },
          } : {}),
          options: { signal: abort.signal, verifyFindings: frozenPlan.findingVerificationEnabled ?? false,
            // Plans saved before this setting existed never make the extra verifier request.
            ...(frozenPlan.missingCodeCheckEnabled ? { definitionLookup: lookupForPlan(frozenPlan) } : {}),
            // Plans saved before this setting existed keep their original fail-closed behaviour.
            keepPossibleFindings: frozenPlan.possibleFindingsEnabled ?? false,
            checkAdditionalFindings: frozenPlan.additionalReviewEnabled ?? false,
            historicalContext: frozenPlan.historicalMemory?.serializedContext,
            feedbackContext: combineFeedbackContext(frozenPlan.feedbackAdaptation?.serializedContext, frozenPlan.prFeedback?.serializedContext) },
          beforeGroup: assertNotSuperseded,
          deadlineAt: groupDeadlineAt,
          finalAttempt: Number(job.attemptsMade ?? 0) + 1 >= Number(job.opts?.attempts ?? 1),
          onCoverage: async coverage => {
            await guard(prisma.analysisJob.updateMany({ where: { id: jobId, repositoryId,
              repository: { userId, isActive: true }, status: { in: [...IN_PROGRESS_REVIEW_STATUSES] } },
              data: { results: JSON.parse(JSON.stringify({ reviewCoverage: coverage, reviewRules: frozenPlan.reviewRules })) } }));
            SocketService.emitStatus(userId, jobId,
              `AI review: ${coverage.completedGroups}/${coverage.totalGroups} groups completed`, 'ANALYZING');
          },
        }));
        const { groupPlan: _groupPlan, reviewContext: _reviewContext, promptGuidelines: _guidelines, resolvedRules: _resolvedRules, discoveredRules: _discoveredRules, investigationEnabled: _investigationEnabled, findingVerificationEnabled: _findingVerificationEnabled, possibleFindingsEnabled: _possibleFindingsEnabled, additionalReviewEnabled: _additionalReviewEnabled, missingCodeCheckEnabled: _missingCodeCheckEnabled, lintersEnabled: _lintersEnabled, ...snapshot } = frozenPlan;
        analysis = { ...snapshot, rawSuggestions: grouped.findings, possibleSuggestions: grouped.possible, reviewCoverage: grouped.coverage };
        await guard(saveReviewCheckpoint(jobId, 'REVIEW', analysis));
      }
      const { rawSuggestions, repoConfig, ruleEvaluation, securityScan, context, feedbackAdaptation, prFeedback,
        historicalMemory, filteredDiff, ignoredFiles, includedFiles, provider, models, dbRules, reviewCoverage, reviewRules, possibleSuggestions = [], linterScan } = analysis;
      const probeTallies = countByProbe(securityScan.findings);

      // The provider call is the step most likely to overrun, so this is the
      // first place it matters whether the review was abandoned while we waited.
      await assertNotSuperseded();

      // 8. FILTER SUGGESTIONS BY MIN_SEVERITY, DEDUPE, SORT MOST SEVERE FIRST
      //
      // Deterministic rule violations AND security findings join the model's
      // findings here. Both are deliberately NOT passed through the min_severity
      // filter: the user configured rules explicitly and the security layer is a
      // hard control, so each engine's own severity decides — burying either
      // behind a repo-wide threshold would make a DETERMINISTIC control silently
      // optional.
      //
      // Linter results follow the same rule for SECURITY-category results; quality
      // results honour min_severity. A linter result on the same line as another
      // finding of the same family is folded into it as corroboration.
      const linterFindings = applyLinterSeverityPolicy(linterScan?.findings ?? [], repoConfig.min_severity);
      const mergedFindings = sortBySeverity(
        deduplicate(bindFindingAnchors(foldLinterFindings([
          ...rawSuggestions.filter((s) => DiffFilterService.isSeverityMet(s.priority, repoConfig.min_severity)),
          ...ruleEvaluation.violations,
          ...securityScan.findings,
        ], linterFindings), filteredDiff)),
      );

      // The risk engine turns the merged list into one number and verdict, and
      // annotates findings whose deterministic detection lines up with a model
      // (or rule) finding on the same lines — corroboration that makes a
      // borderline report much more trustworthy.
      const { findings: suggestions, report: risk } = assessRisk(mergedFindings, {
        blockOnCriticalSecret: repoConfig.security.block_on_critical_secret,
      });
      const feedbackAttribution = adaptationAttribution(suggestions, feedbackAdaptation);

      console.log(
        `🎯 AI Analysis Finished! Found ${rawSuggestions.length} model finding(s) + ${ruleEvaluation.violations.length} rule violation(s) + ${securityScan.findings.length} security finding(s); ${suggestions.length} total after dedupe (${repoConfig.min_severity} threshold applies to model findings only).`,
      );
      await advanceReview(jobId, userId, 'GENERATING', `🎯 Scan Complete: ${suggestions.length} items flagged`);
      SocketService.emitStatus(
        userId,
        jobId,
        `🛡️ Risk engine: ${risk.score}/100 — ${risk.verdict}${risk.blockingCount > 0 ? ` (${risk.blockingCount} blocking)` : ''}`,
        'GENERATING',
      );

      // 6e. TEST-GAP ANALYSIS. Best-effort and additive: it never runs tests,
      //     never blocks the review, and simply goes missing if the provider
      //     cannot do it. Optional-call via the guard inside runTestGapAnalysis
      //     keeps providers (and test doubles) that only implement analyzeCode
      //     working unchanged.
      let testGaps: TestGapReport | null = null;
      try {
        testGaps = await guard(
          runPaidReviewStep(jobId, 'TEST_GAPS', async () => {
            // A retry may already have the main answer and no longer need a
            // vault at all. Unlock only if this optional step still needs work.
            if (!aiDriver) {
              const current = await prisma.repository.findUnique({ where: { id: repositoryId }, include: { user: { include: { vault: true } } } });
              const vault = current?.user.vault;
              if (!vault || vault.provider !== provider) return null;
              aiDriver = AiProviderFactory.getProvider(provider, await EncryptionService.decryptVaultKey(vault, userId));
            }
            return runTestGapAnalysis({
              ghService,
              owner,
              repo,
              ref: headSha,
              changedPaths: includedFiles,
              provider: aiDriver,
              signal: abort.signal,
            });
          }),
        );
        if (testGaps && testGaps.scenarios.length > 0) {
          SocketService.emitStatus(
            userId,
            jobId,
            `🧪 ${testGaps.scenarios.length} missing test scenario(s) suggested`,
            'ANALYZING',
          );
        }
      } catch (err) {
        if (superseded || err instanceof UnrecoverableError) throw err;
        console.warn('⚠️ Test-gap analysis skipped:', (err as Error).message);
      }

      const behavioral = baselineBehavioral(testGaps);
      const riskV2 = assessExplainableRisk(suggestions, {
        blockOnCriticalSecret: repoConfig.security.block_on_critical_secret,
        includedFiles, ignoredFiles, securityChecks: securityScan.checks,
        ruleChecks: ruleEvaluation.checks, testGaps, behavioral,
        context: context?.discovery?.status === 'UNAVAILABLE' ? 'NOT_RUN'
          : context ? context.incomplete || context.treeTruncated || context.droppedPaths.length > 0 ? 'PARTIAL' : 'AVAILABLE' : 'NOT_RUN',
      });

      // Undecided findings stay out of risk and analytics; one already confirmed at the same place is dropped.
      // Undecided SECURITY findings are also posted inline as "Please check" (comment-delivery.service).
      const confirmedPlaces = new Set(suggestions.map(f => `${f.filePath}:${f.lineNumber}`));
      const possible = possibleSuggestions.filter(f => DiffFilterService.isSeverityMet(f.priority, repoConfig.min_severity)
        && !confirmedPlaces.has(`${f.filePath}:${f.lineNumber}`)).slice(0, MAX_POSSIBLE_FINDINGS);
      const artifact = {
            analyticsConfiguration: { riskAlgorithmVersion: RISK_ALGORITHM_VERSION, repoConfig,
              pipelineVersion: reviewCoverage ? 'review_pipeline_3_groups' : 'review_pipeline_2', provider,
              models,
              rules: dbRules.map(r => ({ id: r.id, updatedAt: r.updatedAt })).sort((a, b) => a.id.localeCompare(b.id)) },
            suggestions,
            ...(possible.length ? { possibleSuggestions: possible } : {}),
            ignoredFiles,
            includedFiles,
            reviewCoverage,
            reviewRules,
            config: repoConfig,
            ruleChecks: ruleEvaluation.checks,
            securityChecks: securityScan.checks,
            ...(linterScan ? { linterCoverage: linterScan.coverage } : {}),
            risk,
            riskV2,
            contextDiscovery: context?.discovery,
            testGaps,
            behavioral,
            feedbackAdaptation: feedbackAttribution,
            ...(prFeedback ? { prFeedback: { version: prFeedback.version, suppliedGroups: prFeedback.suppliedGroups } } : {}),
            historicalMemory: historicalMemory
              ? {
                  suppliedPatternIds: historicalMemory.suppliedPatternIds,
                  patternCount: historicalMemory.patterns.length,
                  version: historicalMemory.version,
                  algorithmVersion: historicalMemory.algorithmVersion,
                  truncated: historicalMemory.truncated,
                }
              : undefined,
      };
          const summaryBase = [
            '## 🤖 AI PR Review Summary',
            '',
            reviewCoverage?.files.some(f => f.status === 'FAILED' || f.reason === 'REVIEW_TIME_BUDGET')
              ? '- **Status**: Partial review: some files could not be reviewed (see AI Coverage)'
              : reviewCoverage?.findingVerifications?.some(item => item.status === 'PARTIAL') ? '- **Status**: Audit completed with incomplete finding verification'
              : reviewCoverage?.additionalReviews?.some(item => item.status === 'LIMITED') ? '- **Status**: Review completed with the additional search limited by the finding cap'
              : reviewCoverage?.investigations?.some(item => item.status === 'PARTIAL') ? '- **Status**: Audit completed with partial code investigation'
              : reviewCoverage?.status === 'PARTIAL' ? '- **Status**: Audit completed with skipped files' : '- **Status**: Audit completed',
            `- **AI Review Scope**: up to ${MAX_AI_FINDINGS} prioritized model findings${reviewCoverage ? ' per group' : ''}; automated review is not exhaustive. Deterministic checks are reported separately.`,
            `- **Findings**: ${suggestions.length} actionable items flagged (min severity: \`${repoConfig.min_severity}\`)`,
            ...(reviewCoverage?.additionalReviews?.length ? [
              `- **Additional Search**: ${reviewCoverage.additionalReviews.reduce((n, item) => n + item.addedCandidates, 0)} extra candidates found before verification. Finding limits are disclosed; this is not proof that every bug was found.`,
            ] : []),
            ...(reviewCoverage?.findingVerifications?.length ? [
              `- **Finding Check**: ${reviewCoverage.findingVerifications.reduce((n, item) => n + item.confirmed, 0)} confirmed, ${reviewCoverage.findingVerifications.reduce((n, item) => n + item.rejected, 0)} rejected${(n => n ? ` (${n} security, kept as worth a look)` : '')(reviewCoverage.findingVerifications.reduce((n, item) => n + (item.disputedSecurity ?? 0), 0))}, ${reviewCoverage.findingVerifications.reduce((n, item) => n + item.unverifiable, 0)} unverifiable by a second model pass. This is not independent verification.`,
            ] : []),
            suggestions.length > 0
              ? `- **Breakdown**: ${severityTally(suggestions)}`
              : '- **Breakdown**: no findings',
            reviewCoverage
              ? `- **AI Coverage**: ${reviewCoverage.files.filter(f => f.status === 'REVIEWED').length} reviewed, ${reviewCoverage.files.filter(f => f.status === 'FAILED').length} failed, ${reviewCoverage.files.filter(f => f.status === 'SKIPPED').length} skipped; ${reviewCoverage.completedGroups}/${reviewCoverage.totalGroups} groups completed. See dashboard for file details.`
              : `- **Files Reviewed**: ${includedFiles.length} files (${ignoredFiles.length} ignored via \`.aipr.yml\`)`,
            ...(reviewCoverage?.investigations?.length ? [
              `- **Code Investigation**: ${reviewCoverage.investigations.reduce((n, item) => n + item.toolCalls, 0)} tool requests; ${reviewCoverage.investigations.filter(item => item.status === 'PARTIAL').length} group(s) partial. Limits/failures: ${[...new Set(reviewCoverage.investigations.flatMap(item => item.reasons))].join(', ') || 'none'}. Background code is not counted as reviewed.`,
            ] : []),
            ...(ruleEvaluation.checks.length > 0
              ? [
                  `- **Repository Rules**: ${ruleEvaluation.checks.length} checked — ${
                    ruleEvaluation.checks.filter((c) => c.status === 'FAIL').length
                  } failed, ${
                    ruleEvaluation.checks.filter((c) => c.status === 'PASS').length
                  } passed, ${
                    ruleEvaluation.checks.filter((c) => c.status === 'SKIPPED').length
                  } model-enforced only`,
                ]
              : []),
            ...(securityScan.checks.length > 0
              ? [
                  `- **Security Scans**: SAST ${probeTallies.SAST} · SECRETS ${probeTallies.SECRETS} · DEPENDENCIES ${probeTallies.DEPENDENCIES} — ${
                    securityScan.checks.filter((c) => c.status === 'FAIL').length
                  } probe(s) flagged findings`,
                ]
              : []),
            ...((line => line ? [line] : [])(linterSummaryLine(linterScan?.coverage,
              suggestions.filter(f => f.source === 'LINTER' || f.sources?.includes('LINTER')).length))),
            `- **Security Risk**: ${risk.score}/100 — ${risk.verdict}${risk.blockingCount > 0 ? ` (${risk.blockingCount} blocking)` : ''}`,
            `- **PR Risk v2 (advisory)**: ${riskV2.score}/100 — ${riskV2.verdict}; 0 = lower indicated risk, 100 = higher. Evidence confidence: ${riskV2.coverage.confidence}.`,
            ...(testGaps && testGaps.scenarios.length > 0
              ? [`- **Test Gaps**: ${testGaps.scenarios.length} missing test scenario(s) suggested (see dashboard)`]
              : []),
            ...(possible.length ? [`- **Worth a look**: ${possible.length} possible issue(s) the second check could not confirm; listed below${(n => n ? `. ${n} security issue(s) among them are also posted inline with a "Please check" label` : ', not posted inline')(possible.filter(f => f.agentType === 'SECURITY').length)}`] : []),
            ...(riskV2.verdict === 'BLOCK'
              ? [`> **Advisory BLOCK verdict**: ${riskV2.reasons.join(' ')} GitHub merge protection is not enforced by this report.`]
              : []),
            ...(possible.length ? ['', '## Worth a look', '',
              'The reviewer suspected these, but the supplied code could not confirm or rule them out. Check them by hand.', '',
              ...possible.map((f, i) => `${renderFindingListItem(f, i)}\n   - **Why unconfirmed:** ${escapeText(f.uncertainty ?? 'missing evidence')}`)] : []),
            '',
            '*Automated review powered by [AI PR Reviewer](https://reviewer.shehzaib.com)*',
          ].join('\n');
      await assertNotSuperseded();
      const completed = { artifact, summaryBase, reviewedDiff: filteredDiff };
      await guard(saveReviewCheckpoint(jobId, 'ARTIFACT', completed));
      return await finishAnalysis(completed, ghService);
    } catch (err) {
      const message = (err as Error).message;

      // An abandoned attempt must not be rewritten as a failure. CANCELLED and
      // TIMEOUT are the accurate outcomes and were persisted by whoever stopped
      // the review; overwriting either with FAILED would tell the user their
      // review broke when in fact they — or a clock — ended it deliberately.
      // Re-thrown so BullMQ stops retrying, with no further write.
      if (superseded || err instanceof UnrecoverableError) {
        console.warn(
          `🚫 Job ${jobId} abandoned mid-flight (${superseded ? 'cancelled or timed out' : 'unrecoverable'}). Status left as-is: ${message}`,
        );
        throw err;
      }

      if (err instanceof AiRequestError && !err.retryable) {
        const needsAction = ['ai-invalid-key', 'ai-access-denied', 'ai-billing-required', 'ai-review-too-large', 'ai-prompt-too-large', 'ai-review-group-limit'].includes(err.reason);
        try {
          await markReviewTerminal(jobId, userId, needsAction ? 'SKIPPED' : 'FAILED', message, { reason: err.reason, error: message });
        } catch {
          // Settlement/recovery can retry the database write, never the paid
          // request. A failed terminal write must not make this retryable.
          console.warn('AI review failure settlement pending; recovery will recheck', { reason: err.reason });
        }
        throw new UnrecoverableError(message);
      }

      if (err instanceof DeliveryPendingError) {
        // The analysis is already saved. Wait in Redis without spending a
        // processing attempt, holding a worker slot, or requesting AI again.
        await assertNotSuperseded();
        await advanceReview(jobId, userId, 'POSTING', 'Review saved; waiting to finish GitHub comment delivery.');
        const retryAt = Number.isFinite(err.retryAt) ? err.retryAt! : Date.now() + 30_000;
        await job.moveToDelayed(Math.max(Date.now() + 1000, retryAt), token);
        throw new DelayedError();
      }

      const githubRetryAt = err instanceof AiRequestError ? undefined : githubRateLimitRetryAt(err);
      if (githubRetryAt !== undefined) {
        await assertNotSuperseded();
        // Rate-limit waits are not failed processing attempts. Bound the wait
        // window so a permanently throttled account cannot loop indefinitely.
        const expiresAt = (Number.isFinite(job.timestamp) ? job.timestamp : Date.now()) + 24 * 60 * 60 * 1000;
        if (githubRetryAt > expiresAt) {
          await markReviewTerminal(jobId, userId, 'FAILED', 'GitHub remained rate limited beyond the review delivery window.', { reason: 'github-rate-limit-timeout' });
          throw new UnrecoverableError('GitHub rate-limit waiting window expired');
        }
        SocketService.emitStatus(userId, jobId, 'GitHub rate limit reached; review will resume after the requested wait.', 'RETRYING');
        await job.moveToDelayed(githubRetryAt, token);
        throw new DelayedError();
      }

      const permanent = isPermanentJobError(err);

      // A permanent failure is the user's to fix. SKIPPED reads as "waiting on
      // you" rather than "broken", and UnrecoverableError stops BullMQ replaying
      // a job that cannot succeed. Logged once, not once per attempt.
      if (permanent) {
        console.warn(`⏭️  JOB SKIPPED (needs user action): ${jobId} — ${message}`);

        await markReviewTerminal(jobId, userId, 'SKIPPED', message, { reason: err.reason, error: message });

        throw new UnrecoverableError(message);
      }

      // Transient: log and let BullMQ use the remaining attempts.
      console.error(`🚨 JOB FATALITY (attempt will retry): ${jobId} died:`, err);

      const attempts = Number(job.opts?.attempts ?? 1);
      const willRetry = Number(job.attemptsMade ?? 0) + 1 < attempts;
      const failureStatus = willRetry ? 'RETRYING' : 'FAILED';
      await persistReviewFailure(jobId, userId, failureStatus, message);

      throw err;
    } finally {
      // A review that finishes in 4 seconds must not leave a 10-minute timer
      // armed behind it; otherwise the process holds the job open and the timer
      // later writes TIMEOUT over an already-COMPLETED review.
      clearTimeout(deadline);
      clearInterval(heartbeat);
    }
  },
  {
    connection: redisConnection,
    concurrency: 5,
    settings: { backoffStrategy: reviewBackoff },
  }
);

analysisWorker.on('ready', () => console.log(`👷 Multi-tenant Background worker fleet active.`));
analysisWorker.on('failed', job => {
  void settleFailedQueueJob(job).catch(() => { console.warn('Queue failure settlement pending; recovery will retry'); });
});
analysisWorker.on('error', () => { console.warn('Review queue worker error; recovery will reconcile interrupted jobs'); });
