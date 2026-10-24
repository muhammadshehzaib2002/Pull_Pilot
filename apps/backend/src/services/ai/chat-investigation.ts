import type OpenAI from 'openai';
import { INVESTIGATION_TOOLS, runInvestigation, type InvestigationMessage, type InvestigationTurn } from './investigation-loop';
import { AiRequestError, assertAiCompletion, MAX_AI_OUTPUT_TOKENS, parseAiJson, normalizeAiError } from './ai-request-policy';
import { assertProviderPromptBudget } from './prompt-budget';
import { observeUsage, tokenCount } from './usage';
import type { JsonCompletionRequest } from './providers/base.provider';
import type { InvestigationOptions } from './investigation-types';

export const CHAT_INVESTIGATION_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = INVESTIGATION_TOOLS.map(tool => ({
  type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.input_schema, strict: false },
}));

function chatMessages(messages: InvestigationMessage[], system: string): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  const out: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (typeof message.content === 'string') { out.push({ role: message.role, content: message.content }); continue; }
    const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
    if (message.role === 'assistant') {
      const calls = message.content.filter(block => block.type === 'tool_use').map(block => ({ id: block.id, type: 'function' as const,
        function: { name: block.name, arguments: JSON.stringify(block.input) } }));
      const data = message.providerData as { reasoning_content?: string } | undefined;
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}),
        ...(data?.reasoning_content ? { reasoning_content: data.reasoning_content } : {}) });
    } else {
      if (text) out.push({ role: 'user', content: text });
      for (const block of message.content) if (block.type === 'tool_result') out.push({ role: 'tool', tool_call_id: block.tool_use_id,
        content: typeof block.content === 'string' ? block.content : JSON.stringify(block.content) });
    }
  }
  return out;
}

/** Safe classification only. No upstream body is logged or shown to the user. */
export function investigationError(provider: string, error: unknown): AiRequestError {
  const data = error as { status?: number; error?: { code?: string; param?: string; message?: string }; message?: string };
  if ([400, 422].includes(data?.status ?? 0)) {
    const code = data.error?.code, param = data.error?.param;
    const message = data.error?.message ?? data.message ?? '';
    if (['tools_not_supported', 'unsupported_tools'].includes(code ?? '') || ['tools', 'tool_choice'].includes(param ?? '')
      || /(?:does not|doesn't|not|unsupported).*support.*tools|tools.*(?:not supported|unsupported)/i.test(message)) return new AiRequestError('ai-tools-unsupported', provider);
  }
  return normalizeAiError(provider, error);
}

export async function runChatInvestigation(input: {
  provider: 'GROK' | 'GROQ' | 'DEEPSEEK' | 'OLLAMA'; label: string; client: OpenAI; model: string;
  request: JsonCompletionRequest & { maxContextChars: number }; options: InvestigationOptions;
}) {
  return runInvestigation({ provider: input.provider, request: input.request, options: input.options,
    complete: async (messages, system, tools, signal): Promise<InvestigationTurn> => {
      try {
        const body = { model: input.model, max_tokens: MAX_AI_OUTPUT_TOKENS,
          messages: chatMessages(messages, system), tools: CHAT_INVESTIGATION_TOOLS,
          tool_choice: tools ? 'auto' as const : 'none' as const,
          // Some compatible models cannot combine JSON mode and tools. Only finalization requests force JSON mode.
          ...(!tools ? { response_format: { type: 'json_object' as const } } : {}) };
        assertProviderPromptBudget(input.provider, JSON.stringify(body));
        const response = await input.client.chat.completions.create(body, { signal });
        observeUsage(input.request.onUsage, { provider: input.provider, model: response.model,
          inputTokens: tokenCount(response.usage?.prompt_tokens), outputTokens: tokenCount(response.usage?.completion_tokens),
          cachedInputTokens: tokenCount(response.usage?.prompt_tokens_details?.cached_tokens)
            ?? tokenCount((response.usage as unknown as { prompt_cache_hit_tokens?: number })?.prompt_cache_hit_tokens), cacheWriteTokens: 0 });
        const choice = response.choices[0], message = choice?.message;
        if (!message || message.refusal) throw new AiRequestError('ai-response-blocked', input.label);
        const calls = message.tool_calls ?? [];
        if (calls.length) {
          if (!['tool_calls', 'stop'].includes(choice.finish_reason)) { assertAiCompletion(input.label, choice.finish_reason); throw new AiRequestError('ai-invalid-response'); }
          const content: InvestigationTurn['content'] = [];
          if (message.content) content.push({ type: 'text', text: message.content });
          for (const call of calls) {
            if (call.type !== 'function' || !call.id || call.id.length > 128 || Buffer.byteLength(call.function.arguments, 'utf8') > 4096) throw new AiRequestError('ai-invalid-response');
            content.push({ type: 'tool_use', id: call.id, name: call.function.name, input: parseAiJson(call.function.arguments) });
          }
          const reasoning = (message as unknown as { reasoning_content?: unknown }).reasoning_content;
          return { stop_reason: 'tool_use', content, ...(typeof reasoning === 'string' ? { providerData: { reasoning_content: reasoning } } : {}) };
        }
        assertAiCompletion(input.label, choice.finish_reason);
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: message.content ?? '' }] };
      } catch (error) { throw investigationError(input.label, error); }
    } });
}
