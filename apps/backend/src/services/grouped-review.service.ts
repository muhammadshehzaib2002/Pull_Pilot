import type { AnalyzeOptions, AiSuggestion, BaseAiProvider } from './ai/providers/base.provider';
import type { ReviewContext } from './ai/context-prompt';
import type { InvestigationOptions, InvestigationReport } from './ai/investigation-types';
import type { FindingVerificationReport } from './ai/finding-verification';
import type { AdditionalReviewReport } from './ai/additional-review';
import { AiRequestError } from './ai/ai-request-policy';
import { loadReviewCheckpoint, runPaidReviewStep } from './review-checkpoint.service';
import type { ResolvedRules } from './review-rules/resolver';
import { formatConventions, type DiscoveredRule } from './rule-discovery';
import { contextForReviewGroup, coverageForPlan, finishCoverage, otherChangesForGroup, type ReviewCoverage, type ReviewGroupPlan } from './review-groups';

interface GroupedReviewInput {
  jobId: string;
  plan: ReviewGroupPlan;
  provider: Pick<BaseAiProvider, 'analyzeCode'>;
  rules: string[];
  resolvedRules?: Record<string, ResolvedRules>;
  /** Frozen with the plan, so a retried group sees the same conventions. */
  discoveredRules?: DiscoveredRule[];
  context?: ReviewContext;
  options?: AnalyzeOptions;
  investigationForGroup?: (groupId: string) => InvestigationOptions;
  beforeGroup: () => Promise<void>;
  onCoverage: (coverage: ReviewCoverage) => Promise<void>;
  /** Epoch ms after which no new group may still be running. */
  deadlineAt?: number;
  groupTimeoutMs?: number;
  /** No queue retry is left, so a retryable rejection is final for its group. */
  finalAttempt?: boolean;
}

const MIN_GROUP_MS = 30_000;
/** One slow group fails alone instead of spending the whole review budget. */
export function reviewGroupTimeoutMs(): number {
  const parsed = Number(process.env.REVIEW_GROUP_TIMEOUT_MS);
  return Number.isSafeInteger(parsed) && parsed >= MIN_GROUP_MS ? Math.min(parsed, 10 * 60_000) : 3 * 60_000;
}

async function withGroupTimeout<T>(limitMs: number, outer: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const timer = AbortSignal.timeout(limitMs);
  const signal = outer ? AbortSignal.any([outer, timer]) : timer;
  // Providers pass the signal on; the race also covers one that ignores it.
  const expired = new Promise<never>((_, reject) => timer.addEventListener('abort',
    () => reject(new AiRequestError('ai-group-timeout')), { once: true }));
  expired.catch(() => {});
  try { return await Promise.race([run(signal), expired]); }
  catch (error) { throw timer.aborted && !outer?.aborted ? new AiRequestError('ai-group-timeout') : error; }
}

/** Sequential dispatch bounds provider pressure; each receipt survives queue replay.
 * A group with a final AI failure is disclosed as FAILED and later groups still run. */
export async function runGroupedReview(input: GroupedReviewInput): Promise<{ findings: AiSuggestion[]; possible: AiSuggestion[]; coverage: ReviewCoverage }> {
  const coverage = coverageForPlan(input.plan);
  const possibleFindings: AiSuggestion[] = [];
  const publish = () => input.onCoverage(JSON.parse(JSON.stringify(coverage)));
  await input.beforeGroup();
  await publish();
  if (coverage.files.some(file => file.reason === 'GROUP_LIMIT')) {
    coverage.status = 'PARTIAL';
    await publish();
    throw new AiRequestError('ai-review-group-limit');
  }
  const findings: AiSuggestion[] = [];
  const groupTimeoutMs = input.groupTimeoutMs ?? reviewGroupTimeoutMs();
  let firstFailure: AiRequestError | undefined;
  for (const group of input.plan.groups) {
    input.options?.signal?.throwIfAborted();
    await input.beforeGroup();
    const stage = `REVIEW_GROUP:${group.id}` as const;
    const remainingMs = input.deadlineAt === undefined ? Infinity : input.deadlineAt - Date.now();
    if (remainingMs < Math.min(MIN_GROUP_MS, groupTimeoutMs) && !(await loadReviewCheckpoint(input.jobId, stage))) {
      for (const file of coverage.files) if (file.groupId === group.id) { file.status = 'SKIPPED'; file.reason = 'REVIEW_TIME_BUDGET'; }
      coverage.status = 'PARTIAL';
      await publish();
      continue;
    }
    try {
      const resolved = input.resolvedRules?.[group.id];
      if (input.resolvedRules && !resolved) throw new Error('Saved per-file rules are unavailable; start a new review');
      const result = await runPaidReviewStep<AiSuggestion[] | { findings: AiSuggestion[]; possible?: AiSuggestion[]; investigation?: InvestigationReport; verification?: FindingVerificationReport; additionalReview?: AdditionalReviewReport }>(input.jobId, stage, () => withGroupTimeout(Math.min(groupTimeoutMs, remainingMs), input.options?.signal, async signal => {
        const investigation = input.investigationForGroup?.(group.id);
        let report: InvestigationReport | undefined;
        let verification: FindingVerificationReport | undefined;
        let additionalReview: AdditionalReviewReport | undefined;
        let possible: AiSuggestion[] = [];
        const otherChanges = otherChangesForGroup(input.plan, group);
        const projectConventions = input.discoveredRules?.length ? formatConventions(input.discoveredRules, group.paths) : '';
        const options = { ...input.options, signal, ...(otherChanges ? { otherChanges } : {}), ...(resolved ? { reviewGuidance: resolved.guidance } : {}),
          ...(projectConventions ? { projectConventions } : {}),
          checkpoint: <T>(step: 'DRAFT' | 'ADDITIONAL' | 'VERIFY' | 'VERIFY_MISSING_CODE', run: () => Promise<T>) =>
            runPaidReviewStep(input.jobId, `REVIEW_GROUP:${group.id}:${step}`, run),
          beforeRequest: async () => { await input.beforeGroup(); await input.options?.beforeRequest?.(); },
          onFindingVerification: (value: FindingVerificationReport) => {
            verification = value;
            coverage.findingVerifications = [...(coverage.findingVerifications ?? []).filter(item => item.groupId !== group.id), { ...value, groupId: group.id }];
            input.options?.onFindingVerification?.(value);
          },
          onPossibleFindings: (value: AiSuggestion[]) => { possible = value; },
          onAdditionalReview: (value: AdditionalReviewReport) => {
            additionalReview = value;
            coverage.additionalReviews = [...(coverage.additionalReviews ?? []).filter(item => item.groupId !== group.id), { ...value, groupId: group.id }];
            input.options?.onAdditionalReview?.(value);
          },
          ...(investigation ? { investigation: { ...investigation, onComplete: (value: InvestigationReport) => {
            report = value;
            coverage.investigations = [...(coverage.investigations ?? []).filter(item => item.groupId !== group.id), { ...value, groupId: group.id }];
            investigation.onComplete?.(value);
          } } } : {}) };
        let findings: AiSuggestion[];
        try {
          findings = await input.provider.analyzeCode(group.diff, resolved?.ownerRules ?? input.rules,
            contextForReviewGroup(input.context, group), options);
        } catch (error) {
          // Tool mode keeps room for the tool conversation. A group that fits only without it is reviewed in one
          // pass, and only when no tool-mode request was sent, so nothing already paid for is repeated.
          if (!investigation || !(error instanceof AiRequestError) || error.reason !== 'ai-prompt-too-large' || (report?.requests ?? 0) > 0) throw error;
          const { investigation: _tools, ...singlePass } = options;
          findings = await input.provider.analyzeCode(group.diff, resolved?.ownerRules ?? input.rules,
            contextForReviewGroup(input.context, group), singlePass);
          report = { version: 1, status: 'PARTIAL', requests: 0, toolCalls: 0, reasons: ['PROMPT_LIMIT'] };
          coverage.investigations = [...(coverage.investigations ?? []).filter(item => item.groupId !== group.id), { ...report, groupId: group.id }];
        }
        if (investigation && !report) throw new AiRequestError('ai-investigation-incomplete');
        return investigation || verification || additionalReview || possible.length ? { findings, ...(possible.length ? { possible } : {}), ...(report ? { investigation: report } : {}),
          ...(verification ? { verification } : {}), ...(additionalReview ? { additionalReview } : {}) } : findings;
      }));
      if (Array.isArray(result)) findings.push(...result);
      else {
        findings.push(...result.findings);
        if (result.possible) possibleFindings.push(...result.possible);
        if (result.investigation) coverage.investigations = [
          ...(coverage.investigations ?? []).filter(item => item.groupId !== group.id), { ...result.investigation, groupId: group.id }];
        if (result.verification) coverage.findingVerifications = [
          ...(coverage.findingVerifications ?? []).filter(item => item.groupId !== group.id), { ...result.verification, groupId: group.id }];
        if (result.additionalReview) coverage.additionalReviews = [
          ...(coverage.additionalReviews ?? []).filter(item => item.groupId !== group.id), { ...result.additionalReview, groupId: group.id }];
      }
    } catch (error) {
      // Cancellation, non-AI errors and retryable rejections with a retry left stop
      // the review; any other AI failure only fails its own group.
      const groupOnly = error instanceof AiRequestError && (!error.retryable || input.finalAttempt === true)
        && !input.options?.signal?.aborted;
      for (const file of coverage.files) {
        if (file.groupId === group.id) {
          file.status = 'FAILED';
          file.reason = error instanceof AiRequestError ? error.reason : 'GROUP_INTERRUPTED';
        } else if (!groupOnly && file.status === 'PENDING') file.reason = 'PREVIOUS_GROUP_FAILED';
      }
      coverage.status = 'PARTIAL';
      // A metadata write must not disguise an ambiguous or retryable AI outcome.
      try { await publish(); } catch { /* Successful answers are already checkpointed. */ }
      if (!groupOnly) throw error;
      firstFailure ??= error;
      continue;
    }
    for (const file of coverage.files) if (file.groupId === group.id) file.status = 'REVIEWED';
    coverage.completedGroups++;
    await publish();
  }
  // With nothing reviewed there is no partial review to publish.
  if (coverage.completedGroups === 0 && input.plan.groups.length > 0) throw firstFailure ?? new AiRequestError('ai-group-timeout');
  const complete = finishCoverage(coverage);
  await input.onCoverage(complete);
  return { findings, possible: possibleFindings, coverage: complete };
}
