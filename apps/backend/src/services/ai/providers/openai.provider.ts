import OpenAI from 'openai';
import { BaseAiProvider, AiSuggestion, type AnalyzeOptions, type JsonCompletionRequest } from './base.provider';
import { type ReviewContext } from '../context-prompt';
import { AiRequestError, assertAiCompletion, MAX_AI_OUTPUT_TOKENS, parseAiJson, throwAiError } from '../ai-request-policy';
import { observeUsage, tokenCount } from '../usage';
import { assertProviderPromptBudget } from '../prompt-budget';
import { runOpenAiInvestigation, completeOpenAiResponse } from '../openai-investigation';
import type { InvestigationOptions } from '../investigation-types';

export class OpenAiProvider extends BaseAiProvider {
  private aiClient: OpenAI;

  constructor(apiKey: string) {
    super(apiKey);
    // BullMQ owns explicit transient retries; do not multiply them inside SDKs.
    this.aiClient = new OpenAI({ apiKey, maxRetries: 0 });
  }

  async analyzeCode(diff: string, customRules: string[] = [], context?: ReviewContext, options?: AnalyzeOptions): Promise<AiSuggestion[]> {
    const request = this.prepareReview('OPENAI', diff, customRules, context, options, options?.investigation ? 32 * 1024 : 0);
    if (options?.investigation) {
      const result = await this.investigate(request, options.investigation);
      return this.verifiedReviewResponse('OPENAI', result.raw, diff, context, { ...request, maxContextChars: result.maxContextChars }, options, result.verificationSources);
    }
    const parsed = await this.reviewDraft(request, options);
    return this.verifiedReviewResponse('OPENAI', parsed, diff, context, request, options);
  }

  protected investigate(request: JsonCompletionRequest & { maxContextChars: number }, options: InvestigationOptions) {
    return runOpenAiInvestigation({ client: this.aiClient, model: process.env.OPENAI_MODEL || 'gpt-4o', request, options });
  }

  protected async completeJson(request: JsonCompletionRequest): Promise<unknown> {
    try {
      if (process.env.OPENAI_MODEL) {
        const response = await completeOpenAiResponse({ client: this.aiClient, model: process.env.OPENAI_MODEL,
          messages: [{ role: 'user', content: request.userPrompt }], system: request.systemPrompt, request, signal: request.signal });
        if (response.stop_reason !== 'end_turn') throw new AiRequestError('ai-invalid-response');
        return parseAiJson(response.content.filter(block => block.type === 'text').map(block => block.text).join('\n'));
      }
      assertProviderPromptBudget('OPENAI', request.systemPrompt, request.userPrompt);
      const response = await this.aiClient.chat.completions.create({
        model: 'gpt-4o',
        max_tokens: MAX_AI_OUTPUT_TOKENS,
        messages: [{ role: 'system', content: request.systemPrompt }, { role: 'user', content: request.userPrompt }],
        response_format: { type: 'json_object' },
      }, { signal: request.signal });
      observeUsage(request.onUsage, { provider: 'OPENAI', model: response.model,
        inputTokens: tokenCount(response.usage?.prompt_tokens), outputTokens: tokenCount(response.usage?.completion_tokens),
        cachedInputTokens: tokenCount(response.usage?.prompt_tokens_details?.cached_tokens), cacheWriteTokens: 0 });
      const choice = response.choices[0];
      assertAiCompletion('OpenAI', choice?.finish_reason);
      if (choice?.message.refusal) throw new AiRequestError('ai-response-blocked', 'OpenAI');
      return parseAiJson(choice?.message.content ?? '');
    } catch (error) { throwAiError('OpenAI', error); }
  }
}
