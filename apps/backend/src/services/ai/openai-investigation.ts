import type OpenAI from 'openai';
import { INVESTIGATION_TOOLS, runInvestigation, type InvestigationMessage, type InvestigationTurn } from './investigation-loop';
import { investigationError } from './chat-investigation';
import { AiRequestError, MAX_AI_OUTPUT_TOKENS } from './ai-request-policy';
import { assertProviderPromptBudget } from './prompt-budget';
import { observeUsage, tokenCount } from './usage';
import type { JsonCompletionRequest } from './providers/base.provider';
import type { InvestigationOptions } from './investigation-types';

/** Responses supports reasoning/Codex API models without borrowing Codex app credentials. */
export async function completeOpenAiResponse(input: {
  client: OpenAI; model: string; messages: InvestigationMessage[]; system: string; tools?: boolean;
  request: JsonCompletionRequest; signal?: AbortSignal;
}): Promise<InvestigationTurn> {
  const items: OpenAI.Responses.ResponseInput = [];
  for (const message of input.messages) {
    const data = message.providerData as { output?: OpenAI.Responses.ResponseOutputItem[] } | undefined;
    if (message.role === 'assistant' && data?.output) {
      for (const item of data.output) {
        if (item.type !== 'message' && item.type !== 'function_call' && item.type !== 'reasoning') throw new AiRequestError('ai-invalid-response');
        items.push(item);
      }
      continue;
    }
    if (typeof message.content === 'string') { items.push({ role: message.role, content: message.content }); continue; }
    for (const block of message.content) {
      if (block.type === 'text') items.push({ role: message.role, content: block.text });
      else if (block.type === 'tool_result') items.push({ type: 'function_call_output', call_id: block.tool_use_id,
        output: typeof block.content === 'string' ? block.content : JSON.stringify(block.content) });
    }
  }
  const body: OpenAI.Responses.ResponseCreateParamsNonStreaming = { model: input.model, store: false,
    instructions: input.system, input: items, max_output_tokens: MAX_AI_OUTPUT_TOKENS,
    include: ['reasoning.encrypted_content'],
    ...(input.tools !== undefined ? { tools: INVESTIGATION_TOOLS.map(tool => ({ type: 'function' as const, name: tool.name,
      description: tool.description ?? undefined, parameters: tool.input_schema, strict: false })), tool_choice: input.tools ? 'auto' : 'none' } : {}),
    text: { format: { type: 'json_object' } } };
  assertProviderPromptBudget('OPENAI', JSON.stringify(body));
  try {
    const response = await input.client.responses.create(body, { signal: input.signal });
    observeUsage(input.request.onUsage, { provider: 'OPENAI', model: response.model,
      inputTokens: tokenCount(response.usage?.input_tokens), outputTokens: tokenCount(response.usage?.output_tokens),
      cachedInputTokens: tokenCount(response.usage?.input_tokens_details?.cached_tokens), cacheWriteTokens: 0 });
    if (response.status === 'incomplete') throw new AiRequestError('ai-response-truncated', 'OpenAI');
    if (response.status !== 'completed') throw new AiRequestError('ai-invalid-response', 'OpenAI');
    const content: InvestigationTurn['content'] = [];
    for (const item of response.output) {
      if (item.type === 'message') for (const part of item.content) {
        if (part.type === 'refusal') throw new AiRequestError('ai-response-blocked', 'OpenAI');
        if (part.type === 'output_text') content.push({ type: 'text', text: part.text });
      }
      else if (item.type === 'function_call') {
        if (!item.call_id || item.call_id.length > 128 || Buffer.byteLength(item.arguments, 'utf8') > 4096) throw new AiRequestError('ai-invalid-response');
        let args: unknown; try { args = JSON.parse(item.arguments); } catch { throw new AiRequestError('ai-invalid-response'); }
        content.push({ type: 'tool_use', id: item.call_id, name: item.name, input: args });
      } else if (item.type !== 'reasoning') throw new AiRequestError('ai-invalid-response');
    }
    return { stop_reason: content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn', content,
      providerData: { output: response.output } };
  } catch (error) { throw investigationError('OpenAI', error); }
}

export const runOpenAiInvestigation = (input: {
  client: OpenAI; model: string; request: JsonCompletionRequest & { maxContextChars: number }; options: InvestigationOptions;
}) => runInvestigation({ provider: 'OPENAI', request: input.request, options: input.options,
  complete: (messages, system, tools, signal) => completeOpenAiResponse({ ...input, messages, system, tools, signal }) });
