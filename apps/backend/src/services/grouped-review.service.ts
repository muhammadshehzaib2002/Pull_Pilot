import type { AnalyzeOptions, AiSuggestion, BaseAiProvider } from './ai/providers/base.provider';
import type { ReviewContext } from './ai/context-prompt';
import { AiRequestError } from './ai/ai-request-policy';
import { runPaidReviewStep } from './review-checkpoint.service';
import type { ResolvedRules } from './review-rules/resolver';
import { contextForReviewGroup, coverageForPlan, finishCoverage, type ReviewCoverage, type ReviewGroupPlan } from './review-groups';

interface GroupedReviewInput {
  jobId: string;
  plan: ReviewGroupPlan;
  provider: Pick<BaseAiProvider, 'analyzeCode'>;
  rules: string[];
  resolvedRules?: Record<string, ResolvedRules>;
  context?: ReviewContext;
  options?: AnalyzeOptions;
  beforeGroup: () => Promise<void>;
  onCoverage: (coverage: ReviewCoverage) => Promise<void>;
}

/** Sequential dispatch bounds provider pressure; each receipt survives queue replay. */
export async function runGroupedReview(input: GroupedReviewInput): Promise<{ findings: AiSuggestion[]; coverage: ReviewCoverage }> {
  const coverage = coverageForPlan(input.plan);
  const publish = () => input.onCoverage(JSON.parse(JSON.stringify(coverage)));
  await input.beforeGroup();
  await publish();
  if (coverage.files.some(file => file.reason === 'GROUP_LIMIT')) {
    coverage.status = 'PARTIAL';
    await publish();
    throw new AiRequestError('ai-review-group-limit');
  }
  const findings: AiSuggestion[] = [];
  for (const group of input.plan.groups) {
    input.options?.signal?.throwIfAborted();
    await input.beforeGroup();
    try {
      const resolved = input.resolvedRules?.[group.id];
      if (input.resolvedRules && !resolved) throw new Error('Saved per-file rules are unavailable; start a new review');
      const result = await runPaidReviewStep(input.jobId, `REVIEW_GROUP:${group.id}`, () =>
        input.provider.analyzeCode(group.diff, resolved?.ownerRules ?? input.rules, contextForReviewGroup(input.context, group),
          resolved ? { ...input.options, reviewGuidance: resolved.guidance } : input.options));
      findings.push(...result);
    } catch (error) {
      for (const file of coverage.files) {
        if (file.groupId === group.id) {
          file.status = 'FAILED';
          file.reason = error instanceof AiRequestError ? error.reason : 'GROUP_INTERRUPTED';
        } else if (file.status === 'PENDING') file.reason = 'PREVIOUS_GROUP_FAILED';
      }
      coverage.status = 'PARTIAL';
      // A metadata write must not disguise an ambiguous or retryable AI outcome.
      try { await publish(); } catch { /* Successful answers are already checkpointed. */ }
      throw error;
    }
    for (const file of coverage.files) if (file.groupId === group.id) file.status = 'REVIEWED';
    coverage.completedGroups++;
    await publish();
  }
  const complete = finishCoverage(coverage);
  await input.onCoverage(complete);
  return { findings, coverage: complete };
}
