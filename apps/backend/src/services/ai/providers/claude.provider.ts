import Anthropic from '@anthropic-ai/sdk';
import { BaseAiProvider, AiSuggestion, type AnalyzeOptions, type JsonCompletionRequest } from './base.provider';
import { type ReviewContext } from '../context-prompt';
import { CLAUDE_MODEL } from '../../../utils/constants';
import { assertAiCompletion, MAX_AI_OUTPUT_TOKENS, parseAiJson, throwAiError } from '../ai-request-policy';
import { observeUsage, tokenCount } from '../usage';
import { assertProviderPromptBudget } from '../prompt-budget';
import { runClaudeInvestigation, INVESTIGATION_TOOLS } from '../claude-investigation';
import type { InvestigationOptions } from '../investigation-types';

export class ClaudeProvider extends BaseAiProvider {
  private aiClient: Anthropic;

  constructor(apiKey: string) {
    super(apiKey);
    // BullMQ owns explicit transient retries; do not multiply them inside SDKs.
    this.aiClient = new Anthropic({ apiKey, maxRetries: 0 });
  }

  async analyzeCode(diff: string, customRules: string[] = [], context?: ReviewContext, options?: AnalyzeOptions): Promise<AiSuggestion[]> {
    // Reserve tool schemas/transcript space before selecting optional context.
    const request = this.prepareReview('CLAUDE', diff, customRules, context, options, options?.investigation ? 32 * 1024 : 0);
    if (options?.investigation) {
      try {
        const result = await this.investigate(request, options.investigation);
        return await this.verifiedReviewResponse('CLAUDE', result.raw, diff, context, { ...request, maxContextChars: result.maxContextChars }, options, result.verificationSources);
      } catch (error) { throwAiError('Claude', error); }
    }
    const parsed = await this.reviewDraft(request, options);
    return this.verifiedReviewResponse('CLAUDE', parsed, diff, context, request, options);
  }

  /** Raw SDK errors propagate; callers normalize them (the review path through throwAiError). */
  protected investigate(request: JsonCompletionRequest & { maxContextChars: number }, options: InvestigationOptions) {
    return runClaudeInvestigation({ request, options,
      complete: async (messages, system, tools, signal) => {
        const response = await this.aiClient.messages.create({ model: CLAUDE_MODEL, max_tokens: MAX_AI_OUTPUT_TOKENS,
          system, messages, tools: INVESTIGATION_TOOLS,
          // This installed SDK predates the documented `none` choice.
          tool_choice: { type: tools ? 'auto' : 'none' } as Anthropic.MessageCreateParamsNonStreaming['tool_choice'] }, { signal });
        this.recordUsage(response, request);
        return response;
      } });
  }

  protected async completeJson(request: JsonCompletionRequest): Promise<unknown> {
    try {
      assertProviderPromptBudget('CLAUDE', request.systemPrompt, request.userPrompt);
      const response = await this.aiClient.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: MAX_AI_OUTPUT_TOKENS,
        system: claudeSystem(request),
        messages: [{ role: 'user', content: request.userPrompt }],
      }, { signal: request.signal });
      this.recordUsage(response, request);
      assertAiCompletion('Claude', response.stop_reason);
      const textBlock = response.content.find(b => b.type === 'text');
      const raw = textBlock && 'text' in textBlock ? textBlock.text : '';
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      return parseAiJson(cleaned);
    } catch (error) { throwAiError('Claude', error); }
  }

  private recordUsage(response: Anthropic.Message, request: JsonCompletionRequest) {
    // The installed SDK predates cache fields returned by newer endpoints.
    const usage = response.usage as typeof response.usage & {
      cache_read_input_tokens?: number; cache_creation_input_tokens?: number;
    };
    const input = tokenCount(usage?.input_tokens);
    const cached = tokenCount(usage?.cache_read_input_tokens);
    const written = tokenCount(usage?.cache_creation_input_tokens);
    observeUsage(request.onUsage, { provider: 'CLAUDE', model: response.model,
      inputTokens: input === null ? null : input + (cached ?? 0) + (written ?? 0),
      outputTokens: tokenCount(response.usage?.output_tokens), cachedInputTokens: cached, cacheWriteTokens: written });
  }
}

/**
 * The instructions shared by every review are marked for Anthropic prompt caching; owner rules, guidance and
 * repository conventions follow in an uncached block. Prompt text is unchanged. Below the model's minimum
 * cacheable length the marker is ignored by the API.
 */
export function claudeSystem(request: JsonCompletionRequest): string | Anthropic.TextBlockParam[] {
  const shared = request.cacheableSystemChars ?? 0;
  if (!Number.isSafeInteger(shared) || shared <= 0 || shared > request.systemPrompt.length) return request.systemPrompt;
  const tail = request.systemPrompt.slice(shared);
  // The installed SDK predates cache_control in its message types; the API accepts it.
  const cached = { type: 'text', text: request.systemPrompt.slice(0, shared), cache_control: { type: 'ephemeral' } } as Anthropic.TextBlockParam;
  return tail ? [cached, { type: 'text', text: tail }] : [cached];
}
