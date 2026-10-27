import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { chat, responses, generate, modelOptions, constructors } = vi.hoisted(() => ({
  chat: vi.fn(), responses: vi.fn(), generate: vi.fn(), modelOptions: vi.fn(), constructors: vi.fn(),
}));
vi.mock('openai', () => ({ default: class {
  constructor(options: unknown) { constructors(options); }
  chat = { completions: { create: chat } }; responses = { create: responses };
} }));
vi.mock('@google/generative-ai', async original => ({
  ...await original<typeof import('@google/generative-ai')>(),
  GoogleGenerativeAI: class { getGenerativeModel(options: unknown) { modelOptions(options); return { generateContent: generate }; } },
}));
import { OpenAiProvider } from './providers/openai.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { GrokProvider } from './providers/grok.provider';
import { GroqProvider } from './providers/groq.provider';
import { DeepSeekProvider } from './providers/deepseek.provider';
import { OllamaProvider } from './providers/ollama.provider';

const diff = 'diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-return 1;\n+return 2;';
const json = '{"schemaVersion":2,"findings":[]}';
function toolkit() {
  const saved = new Map<string, unknown>(), execute = vi.fn(async () => ({ content: '{"lines":[{"line":1,"text":"call()"}]}' }));
  return { execute, beforeTurn: vi.fn(async () => {}), onComplete: vi.fn(), checkpoint: async <T>(step: string, run: () => Promise<T>) => {
    if (saved.has(step)) return saved.get(step) as T;
    const result = await run(); saved.set(step, result); return result;
  } };
}
beforeEach(() => vi.resetAllMocks()); afterEach(() => vi.unstubAllEnvs());
describe.each([
  ['GROK', GrokProvider], ['GROQ', GroqProvider], ['DEEPSEEK', DeepSeekProvider], ['OLLAMA', OllamaProvider],
] as const)('%s native investigation', (name, Provider) => {
  it('executes native tool calls, retains provider reasoning, accounts for usage and validates the final answer', async () => {
    const tools = toolkit(), usage = vi.fn();
    chat.mockResolvedValueOnce({ model: 'actual', choices: [{ finish_reason: 'tool_calls', message: { content: null, reasoning_content: 'opaque-provider-reasoning',
      tool_calls: [{ type: 'function', id: 'read-1', function: { name: 'read_file', arguments: '{"path":"app.ts"}' } }] } }], usage: { prompt_tokens: 100, completion_tokens: 10 } })
      .mockResolvedValueOnce({ model: 'actual', choices: [{ finish_reason: 'stop', message: { content: json } }], usage: { prompt_tokens: 200, completion_tokens: 20 } });
    expect(await new Provider(name === 'OLLAMA' ? '' : 'fixture').analyzeCode(diff, [], undefined, { investigation: tools, onUsage: usage })).toEqual([]);
    expect(tools.execute).toHaveBeenCalledWith('read_file', { path: 'app.ts' }, expect.any(AbortSignal), { maxOutputBytes: 8192 });
    expect(chat.mock.calls[1][0].messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', reasoning_content: 'opaque-provider-reasoning' }),
      expect.objectContaining({ role: 'tool', tool_call_id: 'read-1', content: expect.stringContaining('call()') }),
    ]));
    expect(usage).toHaveBeenCalledTimes(2);
    expect(tools.onComplete).toHaveBeenCalledWith(expect.objectContaining({ status: 'COMPLETE', requests: 2, toolCalls: 1 }));
    if (name === 'OLLAMA') expect(constructors).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'ollama' }));
  });
  it('fails clearly for unsupported tools and never silently sends a second paid request', async () => {
    chat.mockRejectedValueOnce({ status: 400, error: { message: 'selected model does not support tools' } });
    await expect(new Provider('fixture').analyzeCode(diff, [], undefined, { investigation: toolkit() })).rejects.toMatchObject({ reason: 'ai-tools-unsupported', retryable: false });
    expect(chat).toHaveBeenCalledOnce();
  });
});
describe('OpenAI Responses/Codex API model investigation', () => {
  it('uses configured model and preserves reasoning and tool-call items in stateless continuation', async () => {
    vi.stubEnv('OPENAI_MODEL', 'configured-codex-model');
    const tools = toolkit(), usage = vi.fn();
    const reasoning = { type: 'reasoning', id: 'r-1', summary: [], encrypted_content: 'opaque-reasoning' };
    const call = { type: 'function_call', id: 'f-1', call_id: 'read-1', name: 'read_file', arguments: '{"path":"app.ts"}', status: 'completed' };
    responses.mockResolvedValueOnce({ status: 'completed', model: 'configured-codex-model', output: [reasoning, call], usage: { input_tokens: 100, output_tokens: 10 } })
      .mockResolvedValueOnce({ status: 'completed', model: 'configured-codex-model', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: json }] }], usage: { input_tokens: 200, output_tokens: 20 } });
    expect(await new OpenAiProvider('fixture').analyzeCode(diff, [], undefined, { investigation: tools, onUsage: usage })).toEqual([]);
    expect(chat).not.toHaveBeenCalled();
    expect(responses.mock.calls[0][0]).toMatchObject({ model: 'configured-codex-model', store: false, include: ['reasoning.encrypted_content'] });
    expect(responses.mock.calls[1][0].input).toEqual(expect.arrayContaining([reasoning, call, expect.objectContaining({ type: 'function_call_output', call_id: 'read-1' })]));
    expect(usage).toHaveBeenCalledTimes(2);
  });
  it('uses Responses for a configured model even when investigation is disabled', async () => {
    vi.stubEnv('OPENAI_MODEL', 'configured-codex-model');
    responses.mockResolvedValueOnce({ status: 'completed', model: 'configured-codex-model', output: [{ type: 'message', content: [{ type: 'output_text', text: json }] }] });
    expect(await new OpenAiProvider('fixture').analyzeCode(diff)).toEqual([]);
    expect(responses.mock.calls[0][0].tools).toBeUndefined(); expect(chat).not.toHaveBeenCalled();
  });
  it('rejects incomplete Responses answers and malformed tool arguments before executing code', async () => {
    const tools = toolkit(); responses.mockResolvedValueOnce({ status: 'incomplete', output: [] });
    await expect(new OpenAiProvider('fixture').analyzeCode(diff, [], undefined, { investigation: tools })).rejects.toMatchObject({ reason: 'ai-response-truncated' });
    expect(tools.execute).not.toHaveBeenCalled();
  });
});
describe('Gemini native function investigation', () => {
  it('preserves thought signatures and returns named function responses without dropping usage or rules', async () => {
    const tools = toolkit(), usage = vi.fn();
    const parts = [{ functionCall: { name: 'read_file', args: { path: 'app.ts' } }, thoughtSignature: 'opaque-signature' }];
    generate.mockResolvedValueOnce({ response: { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts } }], usageMetadata: { promptTokenCount: 100, totalTokenCount: 120 } } })
      .mockResolvedValueOnce({ response: { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: json }] } }], usageMetadata: { promptTokenCount: 200, totalTokenCount: 230 } } });
    expect(await new GeminiProvider('fixture').analyzeCode(diff, ['Keep tenant boundaries'], undefined, { investigation: tools, onUsage: usage })).toEqual([]);
    expect(modelOptions.mock.calls[0][0].systemInstruction).toContain('Keep tenant boundaries');
    expect(generate.mock.calls[1][0].contents).toEqual(expect.arrayContaining([
      { role: 'model', parts }, expect.objectContaining({ role: 'user', parts: [expect.objectContaining({ functionResponse: expect.objectContaining({ name: 'read_file' }) })] }),
    ]));
    expect(usage).toHaveBeenCalledTimes(2);
    expect(tools.onComplete).toHaveBeenCalledWith(expect.objectContaining({ status: 'COMPLETE', toolCalls: 1 }));
  });
});
