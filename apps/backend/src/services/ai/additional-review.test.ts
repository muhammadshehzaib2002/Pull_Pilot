import { afterEach, describe, expect, it, vi } from 'vitest';
import { BaseAiProvider, type AnalyzeOptions, type JsonCompletionRequest } from './providers/base.provider';
import type { ReviewContext } from './context-prompt';
import { additionalReviewEnabled, additionalReviewRequest, combineAdditionalFindings } from './additional-review';
import { reviewEvidenceReferences } from './review-evidence-references';

const diff = 'diff --git a/pay.ts b/pay.ts\n--- a/pay.ts\n+++ b/pay.ts\n@@ -1,4 +1,2 @@\n-verifyIncoming();\n applyIncoming();\n-verifyOutgoing();\n applyOutgoing();';
const refs = [...reviewEvidenceReferences(diff).values()];
const candidate = (index: number) => ({ filePath: 'pay.ts', lineNumber: 0, agentType: 'SECURITY', priority: 'HIGH',
  issue: 'Forged events are accepted after signature verification is removed.', suggestion: 'Restore the required verification before applying events.',
  evidence: { trigger: index ? 'A forged outgoing event.' : 'A forged incoming event.', before: 'Rejected.', after: 'Applied.',
    fixPreserves: 'Valid signed events are accepted.', references: [{ id: refs[index]!.id }] } });
const review = (...findings: unknown[]) => ({ schemaVersion: 2, findings });
const confirm = (request: JsonCompletionRequest) => {
  const payload = JSON.parse(/\n(\{"candidates":.*\})\nEND_UNTRUSTED_CANDIDATES_/.exec(request.userPrompt)![1]!);
  return { schemaVersion: 1, decisions: payload.candidates.map((item: any) => ({ candidateId: item.candidateId, verdict: 'CONFIRMED',
    reason: 'The removed verification permits forged events on this path.', remedy: 'KEEP',
    references: [{ id: refs.find(ref => ref.lineNumber === item.finding.evidence.references[0].lineNumber)!.id }] })) };
};
class Provider extends BaseAiProvider {
  requests: JsonCompletionRequest[] = [];
  replies: Array<unknown | ((request: JsonCompletionRequest) => unknown)> = [];
  async analyzeCode(change = diff, rules: string[] = [], context?: ReviewContext, options?: AnalyzeOptions) {
    const request = this.prepareReview('OPENAI', change, rules, context, options);
    return this.verifiedReviewResponse('OPENAI', await this.reviewDraft(request, options), change, context, request, options);
  }
  protected async completeJson(request: JsonCompletionRequest) {
    this.requests.push(request);
    const reply = this.replies.shift();
    if (reply instanceof Error) throw reply;
    return typeof reply === 'function' ? reply(request) : reply;
  }
}
const enabled = { checkAdditionalFindings: true, verifyFindings: true };
afterEach(() => vi.unstubAllEnvs());

describe('additional distinct-defect review', () => {
  it('recovers a second copy and verifies both before returning either', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(candidate(0)), review(candidate(1)), confirm];
    const onAdditionalReview = vi.fn(), onFindingVerification = vi.fn();
    const findings = await provider.analyzeCode(diff, ['Reject forged events.'], undefined, { ...enabled, onAdditionalReview, onFindingVerification });
    expect(findings).toHaveLength(2);
    expect(findings.map(f => f.evidence!.references[0]!.lineNumber)).toEqual([1, 3]);
    expect(provider.requests).toHaveLength(3);
    expect(provider.requests[1]!.systemPrompt).toContain('each parallel function');
    expect(provider.requests[1]!.systemPrompt).toContain('Reject forged events.');
    expect(provider.requests[1]!.userPrompt).toContain(provider.requests[0]!.userPrompt);
    expect(onAdditionalReview).toHaveBeenCalledWith(expect.objectContaining({ addedCandidates: 1, requests: 1 }));
    expect(onFindingVerification).toHaveBeenCalledWith(expect.objectContaining({ candidates: 2, confirmed: 2 }));
  });
  it('also searches after an empty draft instead of accepting the first empty answer as final', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(), review(candidate(0), candidate(1)), confirm];
    await expect(provider.analyzeCode(diff, [], undefined, enabled)).resolves.toHaveLength(2);
    expect(provider.requests).toHaveLength(3);
  });
  it('keeps clean controls empty without an extra verification request', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(), review()];
    await expect(provider.analyzeCode(diff, [], undefined, enabled)).resolves.toEqual([]);
    expect(provider.requests).toHaveLength(2);
  });
  it('does not count the same cited cause twice or remove its separate sibling', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(candidate(0)), review(candidate(0), candidate(1)), confirm];
    const report = vi.fn();
    await expect(provider.analyzeCode(diff, [], undefined, { ...enabled, onAdditionalReview: report })).resolves.toHaveLength(2);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ duplicateCandidates: 1, addedCandidates: 1 }));
  });
  it('does not promote a safe lookalike that the verifier rejects', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(candidate(0)), review(candidate(1)), (request: JsonCompletionRequest) => {
      const answer = confirm(request); answer.decisions[1].verdict = 'REJECTED';
      answer.decisions[1].reason = 'The supplied contract does not support the claimed trigger on this path.';
      return answer;
    }];
    const findings = await provider.analyzeCode(diff, [], undefined, enabled);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.evidence!.references[0]!.lineNumber).toBe(1);
  });
  it('rejects forged additional citations instead of falling back to the earlier draft', async () => {
    const provider = new Provider('unused');
    const forged = candidate(1); forged.evidence.references[0]!.id = 'e1_' + '0'.repeat(32);
    provider.replies = [review(candidate(0)), review(forged)];
    await expect(provider.analyzeCode(diff, [], undefined, enabled)).rejects.toMatchObject({ validationCode: 'reference-not-supplied' });
    expect(provider.requests).toHaveLength(2);
  });
  it('requires versioned evidence in the follow-up response', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(candidate(0)), []];
    await expect(provider.analyzeCode(diff, [], undefined, enabled)).rejects.toMatchObject({ validationCode: 'schema' });
  });
  it('has a fixed single follow-up and retains the existing total finding cap', async () => {
    const provider = new Provider('unused');
    provider.replies = [review(...Array.from({ length: 10 }, (_, i) => ({ ...candidate(0), issue: 'Distinct candidate ' + i })))];
    const report = vi.fn();
    await provider.analyzeCode(diff, [], undefined, { checkAdditionalFindings: true, verifyFindings: false, onAdditionalReview: report });
    expect(provider.requests).toHaveLength(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ status: 'LIMITED', requests: 0 }));
    expect(() => combineAdditionalFindings(Array(10).fill({}), [{}] as never)).toThrow();
  });
  it('reuses completed drafts and follow-ups if verification is resumed', async () => {
    const provider = new Provider('unused');
    const saved = new Map<string, unknown>();
    const checkpoint: NonNullable<AnalyzeOptions['checkpoint']> = async (step, run) => {
      if (!saved.has(step)) saved.set(step, await run());
      return saved.get(step) as Awaited<ReturnType<typeof run>>;
    };
    provider.replies = [review(candidate(0)), review(candidate(1)), confirm];
    await provider.analyzeCode(diff, [], undefined, { ...enabled, checkpoint });
    await provider.analyzeCode(diff, [], undefined, { ...enabled, checkpoint });
    expect([...saved.keys()]).toEqual(['DRAFT', 'ADDITIONAL', 'VERIFY']);
    expect(provider.requests).toHaveLength(3);
  });
  it('checks cancellation before starting another request', async () => {
    const provider = new Provider('unused'), controller = new AbortController();
    provider.replies = [review(candidate(0)), () => { controller.abort(); return review(candidate(1)); }];
    await expect(provider.analyzeCode(diff, [], undefined, { ...enabled, signal: controller.signal })).rejects.toThrow();
    expect(provider.requests).toHaveLength(2);
  });
  it('is off by default and rejects invalid operator settings before dispatch', async () => {
    expect(additionalReviewEnabled({})).toBe(false);
    const provider = new Provider('unused');
    vi.stubEnv('REVIEW_ADDITIONAL_REVIEW_ENABLED', 'typo');
    await expect(provider.analyzeCode(diff)).rejects.toMatchObject({ reason: 'ai-invalid-configuration' });
    expect(provider.requests).toHaveLength(0);
  });
  it('checks the complete follow-up prompt budget without discarding source', () => {
    vi.stubEnv('OPENAI_MAX_PROMPT_BYTES', '1024');
    expect(() => additionalReviewRequest('OPENAI', { systemPrompt: 'policy', userPrompt: 'x'.repeat(1024) }, [])).toThrowError(expect.objectContaining({ reason: 'ai-prompt-too-large' }));
  });
});
