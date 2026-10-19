import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { create, constructor } = vi.hoisted(() => {
  const create = vi.fn();
  const constructor = vi.fn(function (this: { chat: unknown }) { this.chat = { completions: { create } }; });
  return { create, constructor };
});
vi.mock('openai', () => ({ default: constructor }));
import { DeepSeekProvider } from './deepseek.provider';
import { OllamaProvider } from './ollama.provider';
import { assertProviderEndpoint } from '../provider-endpoint';
import { MAX_AI_OUTPUT_TOKENS } from '../ai-request-policy';

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());
describe.each([
  ['DEEPSEEK', DeepSeekProvider, 'https://api.deepseek.com/v1', 'deepseek-flash', 'deepseek-test-key', 'deepseek-test-key'],
  ['OLLAMA', OllamaProvider, 'http://127.0.0.1:11434/v1', 'qwen2.5-coder:7b', '', 'ollama'],
] as const)('%s requests', (provider, Provider, endpoint, model, credential, sdkKey) => {
  it('uses its endpoint, model and credentials with JSON/output bounds and cancellation', async () => {
    create.mockResolvedValueOnce({ model, choices: [{ finish_reason: 'stop', message: { content: '{"schemaVersion":2,"findings":[]}' } }] });
    const signal = new AbortController().signal, onUsage = vi.fn();
    expect(await new Provider(credential).analyzeCode('diff', [], undefined, { signal, onUsage })).toEqual([]);
    expect(constructor).toHaveBeenCalledWith({ apiKey: sdkKey, baseURL: endpoint, maxRetries: 0 });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ model, max_tokens: MAX_AI_OUTPUT_TOKENS,
      response_format: { type: 'json_object' } }), { signal });
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ provider, model }));
  });
});

it('preserves optional Ollama gateway authentication instead of substituting a dummy key', () => {
  new OllamaProvider('gateway-test-token');
  expect(constructor).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'gateway-test-token' }));
});
it('accounts for DeepSeek cache hits in its documented usage field', async () => {
  create.mockResolvedValueOnce({ model: 'actual-deepseek-model', usage: { prompt_tokens: 20, completion_tokens: 8, prompt_cache_hit_tokens: 12 },
    choices: [{ finish_reason: 'stop', message: { content: '[]' } }] });
  const onUsage = vi.fn();
  await new DeepSeekProvider('test-key').analyzeCode('diff', [], undefined, { onUsage });
  expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'DEEPSEEK', cachedInputTokens: 12 }));
});
it('keeps a DeepSeek key away from other companies and insecure endpoints', () => {
  for (const endpoint of ['https://api.groq.com/openai/v1', 'http://api.deepseek.com/v1', 'https://api.deepseek.com.evil.example/v1']) {
    expect(() => assertProviderEndpoint('DEEPSEEK', endpoint)).toThrow(expect.objectContaining({ reason: 'ai-invalid-configuration' }));
  }
});
it('accepts operator-configured local/remote Ollama URLs while rejecting credentials and URL injection', () => {
  for (const endpoint of ['http://127.0.0.1:11434/v1', 'http://host.docker.internal:11434/v1', 'http://[::1]:11434/v1/', 'https://ollama-gateway.example/v1']) {
    expect(() => assertProviderEndpoint('OLLAMA', endpoint)).not.toThrow();
  }
  for (const endpoint of ['file:///v1', 'https://user:secret@gateway.example/v1', 'http://localhost:11434/api', 'http://localhost:11434/v1?key=secret']) {
    expect(() => assertProviderEndpoint('OLLAMA', endpoint)).toThrow(expect.objectContaining({ reason: 'ai-invalid-configuration' }));
  }
});
