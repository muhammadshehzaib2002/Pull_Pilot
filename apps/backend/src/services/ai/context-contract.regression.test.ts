import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BaseAiProvider, type JsonCompletionRequest } from './providers/base.provider';
import { contextPromptBundle, type ReviewContext } from './context-prompt';

// Reuse frozen public source as text; never execute the fixture or call an AI.
const corpus = JSON.parse(readFileSync(resolve(__dirname,
  '../../../../../benchmarks/corpora/quality-followup-async-20261019.json'), 'utf8'));
class PromptProbe extends BaseAiProvider {
  async analyzeCode() { return []; }
  protected async completeJson(_request: JsonCompletionRequest): Promise<unknown> { throw new Error('Offline test only'); }
  prepare(diff: string, context: ReviewContext) { return this.prepareReview('GROQ', diff, ['REQUIRED_OWNER_RULE'], context); }
}
afterEach(() => vi.unstubAllEnvs());

// 16,000 bytes of code context plus room for the mandatory security checklist, and later the recall checks,
// candidate pass and work record (2,907 bytes) added to the system prompt.
const BUDGET = 19500;
describe('frozen p-map async context regression', () => {
  it.each(corpus.cases)('preserves the source-index contract for $id at 19,500 bytes', (item: any) => {
    vi.stubEnv('AI_MAX_PROMPT_BYTES', String(BUDGET));
    vi.stubEnv('GROQ_MAX_PROMPT_BYTES', String(BUDGET));
    const context: ReviewContext = { files: [
      { path: 'docs/review-contract.md', content: item.contract,
        reasons: ['Documented behavior supplied equally to all reviewers'], hops: 0 },
      ...item.context.map((file: any) => ({ ...file, reasons: ['Frozen related file'], hops: 1 })),
    ], droppedPaths: [], treeTruncated: false, incomplete: false,
      changedSource: item.changedSource, changedSourceIncomplete: true };
    const request = new PromptProbe('unused').prepare(item.diff, context);
    expect(request.userPrompt).toContain('64: @param index - Index of the element in the source array.');
    expect(request.userPrompt).toContain('66: export type Mapper');
    expect(request.userPrompt).toContain('mapper(await value,');
    expect(request.systemPrompt).toContain('REQUIRED_OWNER_RULE');
    expect(Buffer.byteLength(request.systemPrompt + request.userPrompt, 'utf8') + 2).toBeLessThanOrEqual(BUDGET);
    const bundle = contextPromptBundle(context, request.maxContextChars, item.diff);
    expect(request.userPrompt).toContain(bundle.text);
    for (const source of bundle.sources) {
      if (source.side !== 'context') continue;
      const original = context.files.find(file => file.path === source.path)!;
      expect(source.content.split('\n')).toEqual(original.content.split(/\r?\n/)
        .slice(source.startLine - 1, source.startLine - 1 + source.content.split('\n').length));
    }
  });
});
