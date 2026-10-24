import type { AnalyzeOptions, AiSuggestion, BaseAiProvider } from './ai/providers/base.provider';
import type { ReviewContext } from './ai/context-prompt';
import type { InvestigationOptions, InvestigationReport } from './ai/investigation-types';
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
  investigationForGroup?: (groupId: string) => InvestigationOptions;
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
      const result = await runPaidReviewStep<AiSuggestion[] | { findings: AiSuggestion[]; investigation?: InvestigationReport }>(input.jobId, `REVIEW_GROUP:${group.id}`, async () => {
        const investigation = input.investigationForGroup?.(group.id);
        let report: InvestigationReport | undefined;
        const options = { ...input.options, ...(resolved ? { reviewGuidance: resolved.guidance } : {}),
          ...(investigation ? { investigation: { ...investigation, onComplete: (value: InvestigationReport) => {
            report = value;
            coverage.investigations = [...(coverage.investigations ?? []).filter(item => item.groupId !== group.id), { ...value, groupId: group.id }];
            investigation.onComplete?.(value);
          } } } : {}) };
        const findings = await input.provider.analyzeCode(group.diff, resolved?.ownerRules ?? input.rules,
          contextForReviewGroup(input.context, group), options);
        if (investigation && !report) throw new AiRequestError('ai-investigation-incomplete');
        return investigation ? { findings, investigation: report } : findings;
      });
      if (Array.isArray(result)) findings.push(...result);
      else {
        findings.push(...result.findings);
        if (result.investigation) coverage.investigations = [
          ...(coverage.investigations ?? []).filter(item => item.groupId !== group.id), { ...result.investigation, groupId: group.id }];
      }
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
