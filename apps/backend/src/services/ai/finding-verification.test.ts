import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BaseAiProvider, type AnalyzeOptions, type JsonCompletionRequest } from './providers/base.provider';
import type { ReviewContext } from './context-prompt';
import type { AiSuggestion } from './finding-taxonomy';
import { applyFindingVerification, findingVerificationEnabled, possibleFindingsEnabled, verificationCandidates, verificationRequest } from './finding-verification';
import { reviewEvidenceReferences } from './review-evidence-references';

const diff = 'diff --git a/pay.ts b/pay.ts\n--- a/pay.ts\n+++ b/pay.ts\n@@ -1,2 +1 @@\n-verifySignature();\n pay();';
const finding: AiSuggestion = { filePath: 'pay.ts', lineNumber: 1, issue: 'A forged request can mark an unpaid order paid.',
  suggestion: 'Restore signature verification before payment.', agentType: 'SECURITY', priority: 'HIGH' };
const ref = { id: [...reviewEvidenceReferences(diff).keys()][0]! };
const context: ReviewContext = { files: [{ path: 'caller.ts', content: 'deferCleanupIgnoringError();\nregister(paymentHandler);', reasons: ['caller'], hops: 1 }],
  droppedPaths: [], treeTruncated: false, incomplete: false };
const decision = (candidate = finding, overrides: Record<string, unknown> = {}) => ({ candidateId: verificationCandidates([candidate])[0]!.candidateId,
  verdict: 'CONFIRMED', reason: 'The removed signature check previously rejected forged requests.', references: [ref], remedy: 'KEEP', ...overrides });
const envelope = (...decisions: unknown[]) => ({ schemaVersion: 1, decisions });
const apply = (raw: unknown, findings = [finding], ctx: ReviewContext | undefined = context, max = 60000) =>
  applyFindingVerification(raw, findings, diff, ctx, max);

class ScriptedProvider extends BaseAiProvider {
  requests: JsonCompletionRequest[] = [];
  responses: Array<unknown | ((request: JsonCompletionRequest) => unknown)> = [];
  async analyzeCode(change: string, rules: string[] = [], ctx?: ReviewContext, options?: AnalyzeOptions) {
    const request = this.prepareReview('OPENAI', change, rules, ctx, options);
    return this.verifiedReviewResponse('OPENAI', await this.reviewDraft(request, options), change, ctx, request, options);
  }
  protected async completeJson(request: JsonCompletionRequest): Promise<unknown> {
    this.requests.push(request);
    const response = this.responses.shift();
    if (response instanceof Error) throw response;
    return typeof response === 'function' ? response(request) : response;
  }
}

beforeEach(() => vi.stubEnv('REVIEW_FINDING_VERIFICATION_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

describe('source-backed finding verification', () => {
  it('keeps removed-guard security findings and explicit rule violations without requiring an external caller', () => {
    expect(apply(envelope(decision())).findings).toEqual([finding]);
    const ruleFinding = { ...finding, agentType: 'STYLE' as const, priority: 'LOW' as const, issue: 'The change breaks the explicit signature-verification rule.' };
    expect(apply(envelope(decision(ruleFinding)), [ruleFinding]).findings).toEqual([ruleFinding]);
  });
  it('requires real supplied source before a candidate can be rejected', () => {
    const rejected = decision(finding, { verdict: 'REJECTED', reason: 'The shown caller discards the cleanup error.',
      references: [{ path: 'caller.ts', side: 'context', lineNumber: 1, text: 'deferCleanupIgnoringError();' }] });
    expect(apply(envelope(rejected))).toMatchObject({ findings: [], report: { rejected: 1, confirmed: 0 } });
    rejected.references[0]!.text = 'inventedCaller();';
    expect(apply(envelope(rejected))).toMatchObject({ findings: [], possible: [{ issue: finding.issue, confidence: 'POSSIBLE' }],
      report: { status: 'PARTIAL', rejected: 0, unverifiable: 1 } });
  });
  it('keeps a rejected security finding as possible with the dispute, but drops other rejected findings', () => {
    const why = 'The shown caller discards the cleanup error.';
    const cite = [{ path: 'caller.ts', side: 'context', lineNumber: 1, text: 'deferCleanupIgnoringError();' }];
    expect(apply(envelope(decision(finding, { verdict: 'REJECTED', reason: why, references: cite })))).toMatchObject({ findings: [],
      possible: [{ issue: finding.issue, confidence: 'POSSIBLE', uncertainty: 'The second check disputed this security finding: ' + why }],
      report: { status: 'COMPLETE', rejected: 1, disputedSecurity: 1, unverifiable: 0 } });
    const bug = { ...finding, agentType: 'BUG' as const };
    const dropped = apply(envelope(decision(bug, { verdict: 'REJECTED', reason: why, references: cite })), [bug]);
    expect(dropped).toMatchObject({ findings: [], possible: [], report: { rejected: 1 } });
    expect(dropped.report).not.toHaveProperty('disputedSecurity');
  });
  it('reports every verdict with its reason and outcome, including dropped candidates', () => {
    const bug = { ...finding, agentType: 'BUG' as const, issue: 'Cleanup error lost.' };
    const ids = verificationCandidates([finding, bug]).map(c => c.candidateId);
    const cite = [{ path: 'caller.ts', side: 'context', lineNumber: 1, text: 'deferCleanupIgnoringError();' }];
    const result = apply(envelope({ ...decision(), candidateId: ids[0] },
      { ...decision(bug, { verdict: 'REJECTED', reason: 'Discarded by design.', references: cite }), candidateId: ids[1] }), [finding, bug]);
    expect(result.decisions.map(d => [d.finding.issue, d.verdict, d.outcome, d.reason])).toEqual([
      [finding.issue, 'CONFIRMED', 'CONFIRMED', 'The removed signature check previously rejected forged requests.'],
      [bug.issue, 'REJECTED', 'DROPPED', 'Discarded by design.']]);
  });
  it('does not silently turn missing evidence into a clean review', () => {
    const result = apply(envelope(decision(finding, { verdict: 'UNVERIFIABLE', reason: 'The registration/caller is not supplied.', references: [] })));
    expect(result.report).toMatchObject({ status: 'PARTIAL', unverifiable: 1, rejected: 0 });
  });
  it('keeps a supported defect while replacing unsafe fix advice with bounded behavioral advice', () => {
    const result = apply(envelope(decision(finding, { remedy: 'BEHAVIOR_ONLY', suggestion: 'Reject unauthenticated events before applying any payment state changes.', fixPreserves: 'Authenticated events still update payments.' })));
    expect(result.findings[0]).toMatchObject({ issue: finding.issue, priority: 'HIGH', suggestion: 'Reject unauthenticated events before applying any payment state changes.' });
    expect(result.findings[0]).not.toHaveProperty('evidence');
    expect(finding.suggestion).toContain('Restore signature');
  });
  it('preserves source evidence of a real bug while replacing the old remedy postcondition', () => {
    const withEvidence: AiSuggestion = { ...finding, evidence: { version: 2, trigger: 'A forged request.', before: 'Rejected.', after: 'Applied.',
      fixPreserves: 'An unsafe fallback was claimed safe.', references: [{ path: 'pay.ts', side: 'before', lineNumber: 1, sourceLineHash: 'a'.repeat(64) }] } };
    const result = apply(envelope(decision(withEvidence, { remedy: 'BEHAVIOR_ONLY', suggestion: 'Restore signature enforcement while accepting valid signed events.',
      fixPreserves: 'Valid signed events can still update payments.' })), [withEvidence]);
    expect(result.findings[0]!.evidence).toEqual({ ...withEvidence.evidence, fixPreserves: 'Valid signed events can still update payments.' });
    expect(withEvidence.evidence!.fixPreserves).toContain('unsafe');
    expect(() => apply(envelope(decision(finding, { remedy: 'BEHAVIOR_ONLY', suggestion: 'Silently skip required invalidation.' })))).toThrow();
  });
  it('rejects omitted, repeated, stale and foreign candidate decisions rather than losing findings', () => {
    const other = { ...finding, issue: 'A separate real defect.' };
    const ids = verificationCandidates([finding, other]);
    const first = { ...decision(), candidateId: ids[0]!.candidateId };
    for (const raw of [envelope(), envelope(first, first), envelope(decision(other)), envelope({ ...first, candidateId: 'c1_foreign' })]) {
      expect(() => apply(raw)).toThrow();
    }
    expect(() => apply(envelope(first, first), [finding, other])).toThrow();
    expect(() => apply(envelope({ ...decision(), reason: '' }))).toThrow();
  });
  it('downgrades confirmation on unchanged context or omitted source to possible instead of failing the group', () => {
    const unsupported = [
      apply(envelope(decision(finding, { references: [{ path: 'caller.ts', side: 'context', lineNumber: 2, text: 'register(paymentHandler);' }] }))),
      apply(envelope(decision(finding, { verdict: 'REJECTED', references: [{ path: 'caller.ts', side: 'context', lineNumber: 2, text: 'register(paymentHandler);' }] })), [finding], context, 0),
      apply(envelope(decision(finding, { references: [{ id: 'e1_' + '0'.repeat(12) }] }))),
    ];
    for (const result of unsupported) expect(result).toMatchObject({ findings: [], possible: [{ issue: finding.issue, confidence: 'POSSIBLE' }],
      report: { status: 'PARTIAL', confirmed: 0, rejected: 0, unverifiable: 1 } });
  });
  it('keeps the other confirmed findings when one decision cites source that was never supplied', () => {
    const other = { ...finding, issue: 'A separate real defect.' };
    const ids = verificationCandidates([finding, other]);
    const result = apply(envelope({ ...decision(), candidateId: ids[0]!.candidateId },
      { ...decision(other), candidateId: ids[1]!.candidateId, references: [ref, { path: 'caller.ts', side: 'context', lineNumber: 1, text: 'inventedCaller();' }] }),
      [finding, other]);
    expect(result.findings).toEqual([finding]);
    expect(result.possible).toMatchObject([{ issue: other.issue, confidence: 'POSSIBLE' }]);
    expect(result.report).toMatchObject({ status: 'PARTIAL', confirmed: 1, unverifiable: 1 });
  });
  it('confirms a finding whose context-file citation is labelled head when the text matches exactly', () => {
    const result = apply(envelope(decision(finding, { references: [ref, { path: 'caller.ts', side: 'head', lineNumber: 2, text: 'register(paymentHandler);' }] })));
    expect(result).toMatchObject({ findings: [finding], possible: [], report: { status: 'COMPLETE', confirmed: 1 } });
  });
  it('still fails the group on a malformed reference rather than guessing', () => {
    expect(() => apply(envelope(decision(finding, { references: [{ id: 'not-a-reference' }] }))))
      .toThrowError(expect.objectContaining({ validationCode: 'reference-shape' }));
  });
  it('accepts actually read head source, but never rejects on contradictory overlapping excerpts', () => {
    const sources = [{ path: 'caller.ts', side: 'head' as const, startLine: 90, content: 'return observedError;' }];
    const raw = envelope(decision(finding, { verdict: 'REJECTED', references: [{ path: 'caller.ts', side: 'head', lineNumber: 90, text: 'return observedError;' }] }));
    expect(applyFindingVerification(raw, [finding], diff, context, 60000, sources).report.rejected).toBe(1);
    expect(applyFindingVerification(raw, [finding], diff, context, 60000, [...sources, { ...sources[0]!, content: 'return success;' }]))
      .toMatchObject({ possible: [{ issue: finding.issue }], report: { rejected: 0, unverifiable: 1 } });
  });
  it('uses exact IDs regardless of verdict order and never adopts verifier edits to the issue/severity', () => {
    const second = { ...finding, issue: 'Another introduced defect.' };
    const ids = verificationCandidates([finding, second]);
    const result = apply(envelope({ ...decision(second), candidateId: ids[1]!.candidateId, issue: 'forged', priority: 'INFO' },
      { ...decision(), candidateId: ids[0]!.candidateId }), [finding, second]);
    expect(result.findings).toEqual([finding, second]);
  });
  it('bounds the full verification request without truncating mandatory source or candidates', () => {
    vi.stubEnv('OPENAI_MAX_PROMPT_BYTES', '1024');
    expect(() => verificationRequest('OPENAI', { systemPrompt: '', userPrompt: 'mandatory source' }, [finding], [])).toThrowError(expect.objectContaining({ reason: 'ai-prompt-too-large' }));
  });
});

describe('separate verification request', () => {
  it('rejects an invalid operator setting before making even the draft request', async () => {
    vi.stubEnv('REVIEW_FINDING_VERIFICATION_ENABLED', 'typo');
    const provider = new ScriptedProvider('unused');
    await expect(provider.analyzeCode(diff)).rejects.toMatchObject({ reason: 'ai-invalid-configuration' });
    expect(provider.requests).toHaveLength(0);
  });
  it('checks a nonempty draft by default, with owner rules and no extra candidate-generation prompt', async () => {
    vi.stubEnv('REVIEW_FINDING_VERIFICATION_ENABLED', undefined);
    expect(findingVerificationEnabled()).toBe(true);
    const provider = new ScriptedProvider('unused');
    provider.responses = [[finding], envelope(decision())];
    const onFindingVerification = vi.fn();
    await expect(provider.analyzeCode(diff, ['Verify every payment signature.'], context, { onFindingVerification })).resolves.toEqual([finding]);
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]!.systemPrompt).toContain('BINDING OWNER RULES:\n- Verify every payment signature.');
    expect(provider.requests[1]!.systemPrompt).toContain('Do not invent new findings');
    expect(provider.requests[1]!.userPrompt).toContain(provider.requests[0]!.userPrompt);
    expect(onFindingVerification).toHaveBeenCalledWith(expect.objectContaining({ confirmed: 1, rejected: 0 }));
  });
  it('makes no extra request for an empty draft or an explicitly disabled pass', async () => {
    const provider = new ScriptedProvider('unused');
    provider.responses = [{ schemaVersion: 2, findings: [] }, [finding]];
    await expect(provider.analyzeCode(diff)).resolves.toEqual([]);
    await expect(provider.analyzeCode(diff, [], undefined, { verifyFindings: false })).resolves.toEqual([finding]);
    expect(provider.requests).toHaveLength(2);
  });
  it('publishes confirmed findings and keeps an undecided one as worth a look', async () => {
    const other: AiSuggestion = { ...finding, issue: 'A replayed callback can pay the same order twice.' };
    const [first, second] = verificationCandidates([finding, other]).map(candidate => candidate.candidateId);
    const provider = new ScriptedProvider('unused');
    provider.responses = [[finding, other], envelope({ ...decision(), candidateId: first },
      { ...decision(other, { verdict: 'UNVERIFIABLE', references: [], reason: 'Missing required caller.' }), candidateId: second })];
    const onPossibleFindings = vi.fn(), onFindingVerification = vi.fn();
    const result = await provider.analyzeCode(diff, [], context, { onPossibleFindings, onFindingVerification });
    expect(result.map(item => item.issue)).toEqual([finding.issue]);
    expect(onPossibleFindings).toHaveBeenCalledWith([{ ...other, confidence: 'POSSIBLE', uncertainty: 'Missing required caller.' }]);
    expect(onFindingVerification).toHaveBeenCalledWith(expect.objectContaining({ confirmed: 1, unverifiable: 1, status: 'PARTIAL' }));
  });
  it('passes a disputed security finding on as possible, and drops it without failing when worth-a-look is off', async () => {
    const rejected = () => [[finding], envelope(decision(finding, { verdict: 'REJECTED', reason: 'Blocked by the caller.',
      references: [{ path: 'caller.ts', side: 'context', lineNumber: 2, text: 'register(paymentHandler);' }] }))];
    const provider = new ScriptedProvider('unused'), onPossibleFindings = vi.fn();
    provider.responses = rejected();
    await expect(provider.analyzeCode(diff, [], context, { onPossibleFindings })).resolves.toEqual([]);
    expect(onPossibleFindings).toHaveBeenCalledWith([expect.objectContaining({ issue: finding.issue, confidence: 'POSSIBLE' })]);
    provider.responses = rejected(); onPossibleFindings.mockClear();
    await expect(provider.analyzeCode(diff, [], context, { keepPossibleFindings: false, onPossibleFindings })).resolves.toEqual([]);
    expect(onPossibleFindings).not.toHaveBeenCalled();
  });
  it('fails the group when the operator switches worth-a-look off, and on an incomplete response', async () => {
    const provider = new ScriptedProvider('unused');
    const undecided = () => [[finding], envelope(decision(finding, { verdict: 'UNVERIFIABLE', references: [], reason: 'Missing required caller.' }))];
    provider.responses = undecided();
    const onPossibleFindings = vi.fn();
    await expect(provider.analyzeCode(diff, [], context, { keepPossibleFindings: false, onPossibleFindings }))
      .rejects.toMatchObject({ reason: 'ai-finding-verification-incomplete', retryable: false });
    expect(onPossibleFindings).not.toHaveBeenCalled();
    vi.stubEnv('REVIEW_POSSIBLE_FINDINGS_ENABLED', 'false');
    provider.responses = undecided();
    await expect(provider.analyzeCode(diff, [], context)).rejects.toMatchObject({ reason: 'ai-finding-verification-incomplete' });
    vi.stubEnv('REVIEW_POSSIBLE_FINDINGS_ENABLED', 'true');
    provider.responses = [[finding], envelope()];
    await expect(provider.analyzeCode(diff)).rejects.toMatchObject({ validationCode: 'verification-shape' });
  });
  it('accepts only true or false for the worth-a-look switch', () => {
    expect(possibleFindingsEnabled({})).toBe(true);
    expect(possibleFindingsEnabled({ REVIEW_POSSIBLE_FINDINGS_ENABLED: 'false' })).toBe(false);
    expect(() => possibleFindingsEnabled({ REVIEW_POSSIBLE_FINDINGS_ENABLED: 'off' })).toThrowError(expect.objectContaining({ reason: 'ai-invalid-configuration' }));
  });
  it('checkpoints both paid steps and reuses saved answers instead of dispatching again', async () => {
    const saved = new Map<string, unknown>();
    const checkpoint: NonNullable<AnalyzeOptions['checkpoint']> = async (step, run) => {
      if (!saved.has(step)) saved.set(step, await run());
      return saved.get(step) as Awaited<ReturnType<typeof run>>;
    };
    const provider = new ScriptedProvider('unused');
    provider.responses = [[finding], envelope(decision())];
    await provider.analyzeCode(diff, [], context, { checkpoint });
    await provider.analyzeCode(diff, [], context, { checkpoint });
    expect([...saved.keys()]).toEqual(['DRAFT', 'VERIFY']);
    expect(provider.requests).toHaveLength(2);
  });
  it('checks cancellation and access again before the verification request', async () => {
    const controller = new AbortController();
    const provider = new ScriptedProvider('unused');
    provider.responses = [[finding], envelope(decision())];
    const beforeRequest = vi.fn().mockResolvedValueOnce(undefined).mockImplementationOnce(async () => controller.abort());
    await expect(provider.analyzeCode(diff, [], context, { signal: controller.signal, beforeRequest })).rejects.toThrow();
    expect(provider.requests).toHaveLength(1);
    expect(beforeRequest).toHaveBeenCalledTimes(2);
  });
  it('preserves a failed second call instead of falling back to unverified findings', async () => {
    const provider = new ScriptedProvider('unused');
    provider.responses = [[finding], new Error('provider unavailable')];
    await expect(provider.analyzeCode(diff)).rejects.toThrow('provider unavailable');
    expect(provider.requests).toHaveLength(2);
  });
});
