import { FunctionCallingMode, SchemaType, type Content, type FunctionDeclaration, type GoogleGenerativeAI, type Part } from '@google/generative-ai';
import { INVESTIGATION_TOOLS, runInvestigation, type InvestigationTurn } from './investigation-loop';
import { AiRequestError, assertAiCompletion, MAX_AI_OUTPUT_TOKENS } from './ai-request-policy';
import { investigationError } from './chat-investigation';
import { assertProviderPromptBudget } from './prompt-budget';
import { observeUsage, tokenCount } from './usage';
import type { JsonCompletionRequest } from './providers/base.provider';
import type { InvestigationOptions } from './investigation-types';

export function runGeminiInvestigation(input: {
  client: GoogleGenerativeAI; model: string; request: JsonCompletionRequest & { maxContextChars: number }; options: InvestigationOptions;
}) {
  const declarations: FunctionDeclaration[] = INVESTIGATION_TOOLS.map(tool => ({ name: tool.name, description: tool.description,
    parameters: { type: SchemaType.OBJECT, properties: Object.fromEntries(Object.entries(tool.input_schema.properties ?? {}).map(([name, schema]) =>
      [name, (schema as { type: string }).type === 'integer' ? { type: SchemaType.INTEGER as const } : { type: SchemaType.STRING as const }])), required: tool.input_schema.required as string[] ?? [] } }));
  return runInvestigation({ provider: 'GEMINI', request: input.request, options: input.options,
    complete: async (messages, system, tools, signal): Promise<InvestigationTurn> => {
      const names = new Map<string, string>();
      const contents: Content[] = messages.map(message => {
        if (typeof message.content === 'string') return { role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] };
        for (const block of message.content) if (block.type === 'tool_use') names.set(block.id, block.name);
        const original = message.providerData as { parts?: Part[] } | undefined;
        if (message.role === 'assistant' && original?.parts) return { role: 'model', parts: original.parts };
        const parts: Part[] = [];
        for (const block of message.content) {
          if (block.type === 'text') parts.push({ text: block.text });
          else if (block.type === 'tool_result') {
            const name = names.get(block.tool_use_id);
            if (!name) throw new AiRequestError('ai-invalid-response');
            parts.push({ functionResponse: { name, response: { content: block.content, isError: block.is_error ?? false } } });
          }
        }
        return { role: message.role === 'assistant' ? 'model' : 'user', parts };
      });
      const params = { model: input.model, systemInstruction: system, tools: [{ functionDeclarations: declarations }],
        toolConfig: { functionCallingConfig: { mode: tools ? FunctionCallingMode.AUTO : FunctionCallingMode.NONE } },
        generationConfig: { maxOutputTokens: MAX_AI_OUTPUT_TOKENS } };
      assertProviderPromptBudget('GEMINI', JSON.stringify({ ...params, contents }));
      try {
        const result = await input.client.getGenerativeModel(params).generateContent({ contents }, { signal });
        const response = result.response, usage = response.usageMetadata;
        const total = tokenCount(usage?.totalTokenCount), tokens = tokenCount(usage?.promptTokenCount);
        observeUsage(input.request.onUsage, { provider: 'GEMINI', model: input.model, inputTokens: tokens,
          outputTokens: total !== null && tokens !== null && total >= tokens ? total - tokens : null,
          cachedInputTokens: tokenCount(usage?.cachedContentTokenCount), cacheWriteTokens: 0 });
        if (response.promptFeedback?.blockReason) throw new AiRequestError('ai-response-blocked', 'Gemini');
        const candidate = response.candidates?.[0];
        assertAiCompletion('Gemini', candidate?.finishReason);
        const parts = candidate?.content?.parts;
        if (!parts?.length) throw new AiRequestError('ai-invalid-response');
        const content: InvestigationTurn['content'] = [];
        for (const [index, part] of parts.entries()) {
          if ('functionCall' in part && part.functionCall) content.push({ type: 'tool_use',
            id: `gemini_${messages.length}_${index}`, name: part.functionCall.name, input: part.functionCall.args });
          else if ('text' in part && typeof part.text === 'string') content.push({ type: 'text', text: part.text });
          else throw new AiRequestError('ai-invalid-response');
        }
        return { stop_reason: content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn', content,
          // Preserve provider thought signatures verbatim; never log or display them.
          providerData: { parts } };
      } catch (error) { throw investigationError('Gemini', error); }
    } });
}
