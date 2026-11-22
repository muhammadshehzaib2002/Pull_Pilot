import OpenAI from 'openai';
import { BaseAiProvider, AiSuggestion, type AnalyzeOptions, type JsonCompletionRequest } from './base.provider';
import { type ReviewContext } from '../context-prompt';
import { GROQ_BASE_URL, GROQ_MODEL } from '../../../utils/constants';
import { AiRequestError, assertAiCompletion, MAX_AI_OUTPUT_TOKENS, parseAiJson, throwAiError } from '../ai-request-policy';
import { observeUsage, tokenCount } from '../usage';
import { assertProviderPromptBudget } from '../prompt-budget';
import { assertProviderEndpoint } from '../provider-endpoint';
import { runChatInvestigation } from '../chat-investigation';
import type { InvestigationOptions } from '../investigation-types';

export class GroqProvider extends BaseAiProvider {
  private aiClient: OpenAI;

  constructor(apiKey: string) {
    super(apiKey);
    assertProviderEndpoint('GROQ', GROQ_BASE_URL);
    // BullMQ owns explicit transient retries; do not multiply them inside SDKs.
    this.aiClient = new OpenAI({ apiKey, baseURL: GROQ_BASE_URL, maxRetries: 0 });
  }

  async analyzeCode(diff: string, customRules: string[] = [], context?: ReviewContext, options?: AnalyzeOptions): Promise<AiSuggestion[]> {
    const request = this.prepareReview('GROQ', diff, customRules, context, options, options?.investigation ? 32 * 1024 : 0);
    if (options?.investigation) {
      const result = await this.investigate(request, options.investigation);
      return this.verifiedReviewResponse('GROQ', result.raw, diff, context, { ...request, maxContextChars: result.maxContextChars }, options, result.verificationSources);
    }
    const parsed = await this.reviewDraft(request, options);
    return this.verifiedReviewResponse('GROQ', parsed, diff, context, request, options);
  }

  protected investigate(request: JsonCompletionRequest & { maxContextChars: number }, options: InvestigationOptions) {
    return runChatInvestigation({ provider: 'GROQ', label: 'Groq', client: this.aiClient, model: GROQ_MODEL, request, options });
  }

  protected async completeJson(request: JsonCompletionRequest): Promise<unknown> {
    try {
      assertProviderPromptBudget('GROQ', request.systemPrompt, request.userPrompt);
      const response = await this.aiClient.chat.completions.create({
        model: GROQ_MODEL,
        max_tokens: MAX_AI_OUTPUT_TOKENS,
        messages: [{ role: 'system', content: request.systemPrompt }, { role: 'user', content: request.userPrompt }],
        response_format: { type: 'json_object' },
      }, { signal: request.signal });
      observeUsage(request.onUsage, { provider: 'GROQ', model: response.model,
        inputTokens: tokenCount(response.usage?.prompt_tokens), outputTokens: tokenCount(response.usage?.completion_tokens),
        cachedInputTokens: tokenCount(response.usage?.prompt_tokens_details?.cached_tokens), cacheWriteTokens: 0 });
      const choice = response.choices[0];
      assertAiCompletion('Groq', choice?.finish_reason);
      if (choice?.message.refusal) throw new AiRequestError('ai-response-blocked', 'Groq');
      return parseAiJson(choice?.message.content ?? '');
    } catch (error) { throwAiError('Groq', error); }
  }
}
