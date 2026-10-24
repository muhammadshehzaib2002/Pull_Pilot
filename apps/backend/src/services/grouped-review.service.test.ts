import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rows, db } = vi.hoisted(() => ({ rows: new Map<string, any>(), db: {
  findUnique: vi.fn(), create: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(),
} }));
vi.mock('../config/prisma', () => ({ default: { reviewCheckpoint: db } }));
import { runGroupedReview } from './grouped-review.service';
import { planReviewGroups, type ReviewCoverage } from './review-groups';
import { AiRequestError } from './ai/ai-request-policy';
import { resolveGroupRules } from './review-rules/planner';
import { DEFAULT_AIPR_CONFIG } from './config.service';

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
  it('does not repeat a request with an unknown outcome', async () => {
    const request = input();
    request.provider.analyzeCode.mockRejectedValueOnce(new Error('connection lost'));
    await expect(runGroupedReview(request)).rejects.toThrow('connection lost');
    await expect(runGroupedReview(request)).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    expect(request.provider.analyzeCode).toHaveBeenCalledOnce();
    expect(request.coverage.at(-1)?.files.map(file => file.status)).toEqual(['FAILED', 'PENDING', 'PENDING']);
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
