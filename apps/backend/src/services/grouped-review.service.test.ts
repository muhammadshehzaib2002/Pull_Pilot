import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rows, db } = vi.hoisted(() => ({ rows: new Map<string, any>(), db: {
  findUnique: vi.fn(), create: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(),
} }));
vi.mock('../config/prisma', () => ({ default: { reviewCheckpoint: db } }));
import { reviewGroupTimeoutMs, runGroupedReview } from './grouped-review.service';
import { planReviewGroups, type ReviewCoverage } from './review-groups';
import { AiRequestError } from './ai/ai-request-policy';
import { resolveGroupRules } from './review-rules/planner';
import { DEFAULT_AIPR_CONFIG } from './config.service';
import type { AnalyzeOptions } from './ai/providers/base.provider';

const diff = (path: string) => `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n-const value = 1;\n+const value = 2;`;
const plan = () => planReviewGroups(['a/pay.ts', 'b/order.ts', 'c/product.ts'].map(path => diff(path)).join('\n\n'), [], undefined,
  { maxFiles: 1, maxDiffBytes: 12288, maxGroups: 16 });
beforeEach(() => {
  vi.resetAllMocks(); rows.clear();
  db.findUnique.mockImplementation(async ({ where }: any) => rows.get(where.analysisJobId_stage.stage) ?? null);
  db.create.mockImplementation(async ({ data }: any) => {
    if (rows.has(data.stage)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
    rows.set(data.stage, data); return data;
  });
  db.upsert.mockImplementation(async ({ where, create, update }: any) => {
    const stage = where.analysisJobId_stage.stage;
    const row = rows.has(stage) ? { ...rows.get(stage), ...update } : create;
    rows.set(stage, row); return row;
  });
  db.deleteMany.mockImplementation(async ({ where }: any) => ({ count: rows.delete(where.stage) ? 1 : 0 }));
});
function input() {
  const coverage: ReviewCoverage[] = [];
  return { jobId: 'job', plan: plan(), provider: { analyzeCode: vi.fn(async () => []) }, rules: ['owner rule'],
    beforeGroup: vi.fn(async () => {}), onCoverage: vi.fn(async (value: ReviewCoverage) => { coverage.push(structuredClone(value)); }), coverage };
}
describe('grouped paid reviews', () => {
  it('restores additional-search coverage from a saved group without another paid search', async () => {
    const request = input();
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      (args[3] as AnalyzeOptions).onAdditionalReview?.({ version: 1, status: 'COMPLETE', requests: 1, initialCandidates: 1, addedCandidates: 1, duplicateCandidates: 0 });
      return [];
    });
    const first = await runGroupedReview(request), second = await runGroupedReview(request);
    expect(second.coverage.additionalReviews).toEqual(first.coverage.additionalReviews);
    expect(first.coverage.additionalReviews).toHaveLength(3);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('persists finding verification counts and restores them without another model call', async () => {
    const request = input();
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      (args[3] as AnalyzeOptions).onFindingVerification?.({ version: 1, status: 'COMPLETE', candidates: 2, confirmed: 1, rejected: 1, unverifiable: 0 });
      return [];
    });
    const first = await runGroupedReview(request);
    const replay = await runGroupedReview(request);
    expect(first.coverage.findingVerifications).toHaveLength(3);
    expect(replay.coverage.findingVerifications).toEqual(first.coverage.findingVerifications);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('reuses the draft after a rate-limited verifier instead of generating findings again', async () => {
    const request = input();
    const draft = vi.fn(async () => []);
    const verify = vi.fn().mockRejectedValueOnce(new AiRequestError('ai-rate-limited')).mockResolvedValue([]);
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      const options = args[3] as AnalyzeOptions;
      await options.checkpoint!('DRAFT', draft);
      await options.checkpoint!('VERIFY', verify);
      return [];
    });
    await expect(runGroupedReview(request)).rejects.toMatchObject({ reason: 'ai-rate-limited' });
    await runGroupedReview(request);
    expect(draft).toHaveBeenCalledTimes(3);
    expect(verify).toHaveBeenCalledTimes(4);
  });
  it('keeps uncertain verification visible as a failed group with partial coverage', async () => {
    const request = input();
    request.provider.analyzeCode.mockImplementationOnce(async (...args: unknown[]) => {
      (args[3] as AnalyzeOptions).onFindingVerification?.({ version: 1, status: 'PARTIAL', candidates: 1, confirmed: 0, rejected: 0, unverifiable: 1 });
      throw new AiRequestError('ai-finding-verification-incomplete');
    });
    await expect(runGroupedReview(request)).resolves.toMatchObject({ coverage: { status: 'PARTIAL', completedGroups: 2 } });
    expect(request.coverage.at(-1)).toMatchObject({ status: 'PARTIAL', findingVerifications: [expect.objectContaining({ unverifiable: 1 })] });
    expect(request.coverage.at(-1)?.files[0]).toMatchObject({ status: 'FAILED', reason: 'ai-finding-verification-incomplete' });
    await expect(runGroupedReview(request)).resolves.toMatchObject({ coverage: { status: 'PARTIAL', completedGroups: 2 } });
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('persists investigation coverage with the group answer and restores it on replay without tools', async () => {
    const request = input();
    const report = { version: 1 as const, status: 'PARTIAL' as const, requests: 3, toolCalls: 2, reasons: ['SEARCH_PARTIAL' as const] };
    const factory = vi.fn(() => ({ execute: vi.fn(), checkpoint: async <T>(_key: string, run: () => Promise<T>) => run(), beforeTurn: vi.fn() }));
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      const options = args[3] as { investigation: { onComplete: (value: typeof report) => void } };
      options.investigation.onComplete(report); return [];
    });
    const first = await runGroupedReview({ ...request, investigationForGroup: factory });
    expect(first.coverage.status).toBe('PARTIAL');
    expect(first.coverage.investigations).toHaveLength(3);
    expect(first.coverage.files.every(file => file.status === 'REVIEWED')).toBe(true);
    factory.mockImplementation(() => { throw new Error('must use saved answer'); });
    const replay = await runGroupedReview({ ...request, investigationForGroup: factory });
    expect(replay.coverage).toEqual(first.coverage);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
    expect(factory).toHaveBeenCalledTimes(3);
  });
  it('reviews a group in one pass when only tool mode is too large, but never after a paid tool request', async () => {
    const request = input();
    const factory = vi.fn(() => ({ execute: vi.fn(), checkpoint: async <T>(_key: string, run: () => Promise<T>) => run(), beforeTurn: vi.fn() }));
    const finding = { filePath: 'a/pay.ts', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue: 'x', suggestion: 'y' };
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      if ((args[3] as AnalyzeOptions).investigation) throw new AiRequestError('ai-prompt-too-large', 'Claude');
      return [finding];
    });
    const result = await runGroupedReview({ ...request, investigationForGroup: factory });
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(6);
    expect(result.findings).toHaveLength(3);
    expect(result.coverage.files.every(file => file.status === 'REVIEWED')).toBe(true);
    expect(result.coverage.investigations).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'PARTIAL', requests: 0, reasons: ['PROMPT_LIMIT'] })]));
    expect(result.coverage.investigations).toHaveLength(3);
    // Once a tool-mode request was made, a size failure is a failure, not a second paid review.
    const paid = input();
    paid.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      const options = args[3] as AnalyzeOptions;
      if (!options.investigation) throw new Error('must not fall back');
      options.investigation.onComplete?.({ version: 1, status: 'PARTIAL', requests: 1, toolCalls: 1, reasons: ['INTERRUPTED'] });
      throw new AiRequestError('ai-prompt-too-large', 'Claude');
    });
    rows.clear();
    await expect(runGroupedReview({ ...paid, investigationForGroup: factory })).rejects.toMatchObject({ reason: 'ai-prompt-too-large' });
    expect(paid.provider.analyzeCode.mock.calls.every(call => Boolean((call[3] as AnalyzeOptions).investigation))).toBe(true);
  });
  it('dispatches frozen scoped rules and guidance, reusing paid answers on replay', async () => {
    const request = input();
    const config = { ...DEFAULT_AIPR_CONFIG, review_rules: { version: 1 as const, builtin_packs: true,
      scoped: [{ id: 'payment', include: ['a/**'], guideline: 'Keep the original retry key' }] } };
    const resolvedRules = resolveGroupRules(request.plan, config, [], undefined, { REVIEW_RULE_PACKS_MODE: 'on' });
    const frozen = structuredClone(resolvedRules);
    config.review_rules.scoped[0].guideline = 'Edited after dispatch';
    await runGroupedReview({ ...request, resolvedRules: frozen });
    const calls = request.provider.analyzeCode.mock.calls as unknown as [string, string[], unknown, { reviewGuidance: string }][];
    expect(calls[0][1].join('\n')).toContain('Keep the original retry key');
    expect(calls[1][1].join('\n')).not.toContain('retry key');
    expect(calls[0][3].reviewGuidance).toContain('Pack javascript-typescript@');
    await runGroupedReview({ ...request, resolvedRules: frozen });
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('returns undecided findings apart from confirmed ones and restores them on replay without another paid call', async () => {
    const request = input();
    const possible = { filePath: 'a/pay.ts', lineNumber: 1, agentType: 'BUG', issue: 'maybe', suggestion: 's', priority: 'HIGH', confidence: 'POSSIBLE' as const };
    request.provider.analyzeCode.mockImplementation(async (...args: unknown[]) => {
      if ((args[0] as string).includes('a/pay.ts')) (args[3] as AnalyzeOptions).onPossibleFindings?.([possible]);
      return [];
    });
    const first = await runGroupedReview(request), replay = await runGroupedReview(request);
    expect(first.findings).toEqual([]);
    expect(first.possible).toEqual([possible]);
    expect(replay.possible).toEqual([possible]);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('tells each group which files the other groups change', async () => {
    const request = input();
    await runGroupedReview(request);
    const calls = request.provider.analyzeCode.mock.calls as unknown as [string, string[], unknown, { otherChanges?: string }][];
    expect(calls).toHaveLength(3);
    for (const [groupDiff, , , options] of calls) {
      const own = ['a/pay.ts', 'b/order.ts', 'c/product.ts'].find(path => groupDiff.includes(path))!;
      expect(options.otherChanges).toContain('OTHER FILES CHANGED IN THIS PR');
      expect(options.otherChanges).not.toContain(`"${own}"`);
      for (const other of ['a/pay.ts', 'b/order.ts', 'c/product.ts'].filter(path => path !== own)) expect(options.otherChanges).toContain(`"${other}" modified`);
    }
  });
  it('records empty answers as reviewed and reuses every encrypted answer on replay', async () => {
    const request = input();
    const result = await runGroupedReview(request);
    expect(result.coverage).toMatchObject({ status: 'COMPLETE', totalGroups: 3, completedGroups: 3 });
    expect(result.coverage.files.every(file => file.status === 'REVIEWED')).toBe(true);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
    await runGroupedReview(request);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
    expect(JSON.stringify([...rows.values()])).not.toContain('const value');
  });
  it('resumes after a rate rejection without repeating the successful group', async () => {
    const request = input();
    request.provider.analyzeCode.mockResolvedValueOnce([]).mockRejectedValueOnce(new AiRequestError('ai-rate-limited', 'Grok', 429));
    await expect(runGroupedReview(request)).rejects.toMatchObject({ retryable: true });
    expect(request.coverage.at(-1)?.files.map(file => file.status)).toEqual(['REVIEWED', 'FAILED', 'PENDING']);
    expect(request.coverage.at(-1)?.files[2].reason).toBe('PREVIOUS_GROUP_FAILED');
    expect(request.coverage.at(-1)?.completedGroups).toBe(1);
    expect((await runGroupedReview(request)).coverage.status).toBe('COMPLETE');
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(4);
    expect(request.provider.analyzeCode.mock.calls.filter(([text]) => text.includes('a/pay.ts'))).toHaveLength(1);
  });
  it('on the final attempt, fails only the rate-limited group and keeps the saved and later answers', async () => {
    const request = input();
    request.provider.analyzeCode.mockResolvedValueOnce([]).mockRejectedValueOnce(new AiRequestError('ai-rate-limited', 'Grok', 429));
    await expect(runGroupedReview(request)).rejects.toMatchObject({ retryable: true });
    request.provider.analyzeCode.mockRejectedValueOnce(new AiRequestError('ai-rate-limited', 'Grok', 429));
    const last = await runGroupedReview({ ...request, finalAttempt: true });
    expect(last.coverage.files.map(file => [file.status, file.reason])).toEqual([
      ['REVIEWED', undefined], ['FAILED', 'ai-rate-limited'], ['REVIEWED', undefined]]);
    expect(last.coverage).toMatchObject({ status: 'PARTIAL', completedGroups: 2 });
    expect(request.provider.analyzeCode.mock.calls.filter(([text]) => text.includes('a/pay.ts'))).toHaveLength(1);
  });
  it('on the final attempt, still fails the review if every group is rate limited', async () => {
    const request = input();
    request.provider.analyzeCode.mockRejectedValue(new AiRequestError('ai-provider-unavailable', 'Gemini', 503));
    await expect(runGroupedReview({ ...request, finalAttempt: true })).rejects.toMatchObject({ reason: 'ai-provider-unavailable' });
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('does not repeat a request with an unknown outcome', async () => {
    const request = input();
    request.provider.analyzeCode.mockRejectedValueOnce(new Error('connection lost'));
    await expect(runGroupedReview(request)).rejects.toThrow('connection lost');
    expect(request.coverage.at(-1)?.files.map(file => file.status)).toEqual(['FAILED', 'PENDING', 'PENDING']);
    // On replay the unconfirmed group stays failed; the other groups still run.
    const replay = await runGroupedReview(request);
    expect(replay.coverage.files.map(file => [file.status, file.reason])).toEqual([
      ['FAILED', 'ai-request-unconfirmed'], ['REVIEWED', undefined], ['REVIEWED', undefined]]);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
    expect(request.provider.analyzeCode.mock.calls.filter(([text]) => text.includes('a/pay.ts'))).toHaveLength(1);
  });
  it('keeps reviewing later groups after a final AI failure and returns their findings', async () => {
    const request = input();
    const finding = (issue: string) => ({ filePath: 'x', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue, suggestion: 's' });
    request.provider.analyzeCode.mockResolvedValueOnce([finding('first')] as never)
      .mockRejectedValueOnce(new AiRequestError('ai-invalid-response', 'Groq'))
      .mockResolvedValueOnce([finding('third')] as never);
    const result = await runGroupedReview(request);
    expect(result.findings.map(f => f.issue)).toEqual(['first', 'third']);
    expect(result.coverage).toMatchObject({ status: 'PARTIAL', totalGroups: 3, completedGroups: 2 });
    expect(result.coverage.files.map(file => [file.status, file.reason])).toEqual([
      ['REVIEWED', undefined], ['FAILED', 'ai-invalid-response'], ['REVIEWED', undefined]]);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
  it('fails only the group that exceeds its time limit, even if the provider ignores the signal', async () => {
    const request = input();
    let signal: AbortSignal | undefined;
    request.provider.analyzeCode.mockImplementationOnce(async (...args: unknown[]) => {
      signal = (args[3] as { signal: AbortSignal }).signal;
      return new Promise(() => {});
    });
    const result = await runGroupedReview({ ...request, groupTimeoutMs: 20 });
    expect(signal?.aborted).toBe(true);
    expect(result.coverage.files.map(file => [file.status, file.reason])).toEqual([
      ['FAILED', 'ai-group-timeout'], ['REVIEWED', undefined], ['REVIEWED', undefined]]);
    expect(result.coverage.status).toBe('PARTIAL');
  });
  it('still fails the review when every group fails', async () => {
    const request = input();
    request.provider.analyzeCode.mockRejectedValue(new AiRequestError('ai-response-truncated', 'Claude'));
    await expect(runGroupedReview(request)).rejects.toMatchObject({ reason: 'ai-response-truncated' });
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
    expect(request.coverage.at(-1)?.files.every(file => file.status === 'FAILED')).toBe(true);
  });
  it('skips unstarted groups near the review deadline but still uses saved answers', async () => {
    const request = input();
    const deadlineAt = Date.now() + 10 * 60_000;
    const clock = vi.spyOn(Date, 'now');
    request.provider.analyzeCode.mockImplementationOnce(async () => { clock.mockReturnValue(deadlineAt - 1000); return []; });
    try {
      const result = await runGroupedReview({ ...request, deadlineAt });
      expect(result.coverage.files.map(file => [file.status, file.reason])).toEqual([
        ['REVIEWED', undefined], ['SKIPPED', 'REVIEW_TIME_BUDGET'], ['SKIPPED', 'REVIEW_TIME_BUDGET']]);
      expect(result.coverage.status).toBe('PARTIAL');
      expect(request.provider.analyzeCode).toHaveBeenCalledOnce();
      await expect(runGroupedReview({ ...request, deadlineAt: deadlineAt - 5000 })).resolves.toMatchObject({ coverage: { completedGroups: 1 } });
      expect(request.provider.analyzeCode).toHaveBeenCalledOnce();
    } finally { clock.mockRestore(); }
  });
  it('reads the per-group time limit from deployment settings within safe bounds', () => {
    for (const [value, expected] of [['', 180_000], ['45000', 45_000], ['1000', 180_000], ['abc', 180_000], ['9999999', 600_000]] as const) {
      vi.stubEnv('REVIEW_GROUP_TIMEOUT_MS', value);
      expect(reviewGroupTimeoutMs()).toBe(expected);
    }
    vi.unstubAllEnvs();
  });
  it('stops subsequent dispatch after cancellation', async () => {
    const request = input(); const abort = new AbortController();
    request.provider.analyzeCode.mockImplementationOnce(async () => { abort.abort(); return []; });
    await expect(runGroupedReview({ ...request, options: { signal: abort.signal } })).rejects.toThrow();
    expect(request.provider.analyzeCode).toHaveBeenCalledOnce();
    expect(request.coverage.at(-1)?.files.map(file => file.status)).toEqual(['REVIEWED', 'PENDING', 'PENDING']);
  });
  it('does not dispatch when the group cap is exceeded', async () => {
    const request = input();
    request.plan = planReviewGroups(['a/pay.ts', 'b/order.ts'].map(path => diff(path)).join('\n\n'), [], undefined,
      { maxFiles: 1, maxDiffBytes: 12000, maxGroups: 1 });
    await expect(runGroupedReview(request)).rejects.toMatchObject({ reason: 'ai-review-group-limit' });
    expect(request.provider.analyzeCode).not.toHaveBeenCalled();
    expect(request.coverage.at(-1)?.files.every(file => file.status === 'SKIPPED')).toBe(true);
  });
  it('cannot turn a failed progress write into a second paid request', async () => {
    const request = input();
    request.onCoverage.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('progress unavailable'));
    await expect(runGroupedReview(request)).rejects.toThrow('progress unavailable');
    await runGroupedReview(request);
    expect(request.provider.analyzeCode).toHaveBeenCalledTimes(3);
  });
});
