import { beforeEach, describe, expect, it, vi } from 'vitest';
const { db } = vi.hoisted(() => ({ db: { findUnique: vi.fn(async () => null), create: vi.fn(async ({ data }: any) => data),
  upsert: vi.fn(async ({ create }: any) => create), deleteMany: vi.fn(async () => ({ count: 0 })) } }));
vi.mock('../../config/prisma', () => ({ default: { reviewCheckpoint: db } }));
import { BaseAiProvider, type JsonCompletionRequest } from '../ai/providers/base.provider';
import { verificationRequest } from '../ai/finding-verification';
import { runGroupedReview } from '../grouped-review.service';
import { planReviewGroups } from '../review-groups';
import { formatConventions } from './index';
import { makeRule } from './shared';

const diff = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old();\n+prisma.user.findMany();`;
const soft = makeRule({ source: 'CODE_PATTERN', guideline: 'Reads must filter deletedAt.', evidence: '9 of 10 reads', confidence: 'HIGH' });
const webOnly = makeRule({ source: 'INSTRUCTIONS', guideline: 'Web pages must use the shared layout.', evidence: 'apps/web/AGENTS.md:3', confidence: 'HIGH', include: ['web/**'] });

class CaptureProvider extends BaseAiProvider {
  requests: JsonCompletionRequest[] = [];
  protected async completeJson(request: JsonCompletionRequest) { this.requests.push(request); return { schemaVersion: 2, findings: [] }; }
  async analyzeCode(text: string, rules: string[] = [], context?: never, options?: Parameters<BaseAiProvider['analyzeCode']>[3]) {
    const request = this.prepareReview('GROK', text, rules, context, options);
    return this.reviewResponse(await this.completeJson(request), text, context, request.maxContextChars);
  }
}

describe('learned conventions in review prompts', () => {
  beforeEach(() => { db.findUnique.mockClear(); });

  it('adds conventions to the system prompt apart from binding owner rules, and omits the block when there are none', async () => {
    const provider = new CaptureProvider('unused-fixture-key');
    await provider.analyzeCode(diff('api/a.ts'), ['Owner rule'], undefined, { projectConventions: formatConventions([soft], ['api/a.ts']) });
    const prompt = provider.requests[0].systemPrompt;
    expect(prompt.indexOf('ADDITIONAL USER RULES TO ENFORCE')).toBeLessThan(prompt.indexOf('PROJECT CONVENTIONS'));
    expect(prompt).toContain('[code pattern; 9 of 10 reads] Reads must filter deletedAt.');
    await provider.analyzeCode(diff('api/a.ts'), [], undefined, {});
    expect(provider.requests[1].systemPrompt).not.toContain('PROJECT CONVENTIONS');
  });

  it('shows the verifier the conventions as non-binding context, never as owner rules', () => {
    const request = verificationRequest('GROK', { systemPrompt: 's', userPrompt: 'u' }, [], ['Owner rule'], [], formatConventions([soft], ['a.ts']));
    const binding = request.systemPrompt.slice(request.systemPrompt.indexOf('BINDING OWNER RULES'), request.systemPrompt.indexOf('NOT BINDING'));
    expect(binding).toContain('Owner rule');
    expect(binding).not.toContain('deletedAt');
    expect(request.systemPrompt).toContain('NOT BINDING (learned, not owner rules). PROJECT CONVENTIONS');
    expect(verificationRequest('GROK', { systemPrompt: 's', userPrompt: 'u' }, [], [], []).systemPrompt).not.toContain('NOT BINDING');
  });

  it('gives each review group only the conventions whose scope covers its files', async () => {
    const plan = planReviewGroups([diff('web/page.ts'), diff('api/a.ts')].join('\n\n'), [], undefined, { maxFiles: 1, maxDiffBytes: 12288, maxGroups: 16 });
    const analyzeCode = vi.fn(async () => []);
    await runGroupedReview({ jobId: 'job', plan, provider: { analyzeCode }, rules: [], discoveredRules: [soft, webOnly],
      beforeGroup: async () => {}, onCoverage: async () => {} });
    const conventions = (analyzeCode.mock.calls as unknown as [string, string[], unknown, { projectConventions?: string }][])
      .map(call => [call[0].includes('web/page.ts'), call[3].projectConventions ?? '']);
    for (const [isWeb, text] of conventions) {
      expect(text).toContain('Reads must filter deletedAt.');
      expect((text as string).includes('shared layout')).toBe(isWeb);
    }
    expect(conventions).toHaveLength(2);
  });
});
