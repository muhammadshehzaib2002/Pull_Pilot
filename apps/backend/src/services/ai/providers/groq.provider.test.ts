import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
const { create, constructor } = vi.hoisted(() => {
  const create = vi.fn();
  const constructor = vi.fn(function (this: { chat: unknown }) { this.chat = { completions: { create } }; });
  return { create, constructor };
});
vi.mock('openai', () => ({ default: constructor }));
import { GrokProvider } from './grok.provider';
import { GroqProvider } from './groq.provider';
import { assertProviderEndpoint } from '../provider-endpoint';
import { MAX_AI_OUTPUT_TOKENS } from '../ai-request-policy';

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe.each([
  ['GROK', GrokProvider, 'https://api.x.ai/v1', 'grok-4.7', 'xai-test-only'],
  ['GROQ', GroqProvider, 'https://api.groq.com/openai/v1', 'openai/gpt-oss-120b', 'gsk-test-only'],
] as const)('%s routing', (provider, Provider, endpoint, model, key) => {
  it('keeps the key, endpoint, requested model and usage identity together', async () => {
    create.mockResolvedValueOnce({ model, choices: [{ finish_reason: 'stop', message: { content: '{"schemaVersion":2,"findings":[]}' } }] });
    const onUsage = vi.fn(), signal = new AbortController().signal;
    await expect(new Provider(key).analyzeCode('diff', [], undefined, { onUsage, signal })).resolves.toEqual([]);
    expect(constructor).toHaveBeenCalledWith({ apiKey: key, baseURL: endpoint, maxRetries: 0 });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ model, max_tokens: MAX_AI_OUTPUT_TOKENS,
      response_format: { type: 'json_object' } }), { signal });
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ provider, model }));
  });
  it('rejects a stale cross-company override before creating an SDK client', async () => {
    vi.resetModules();
    vi.stubEnv(`${provider}_BASE_URL`, provider === 'GROK' ? 'https://api.groq.com/openai/v1' : 'https://api.x.ai/v1');
    const Module = provider === 'GROK' ? (await import('./grok.provider')).GrokProvider : (await import('./groq.provider')).GroqProvider;
    expect(() => new Module(key)).toThrow(expect.objectContaining({ reason: 'ai-invalid-configuration', retryable: false }));
    expect(constructor).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('endpoint validation', () => {
  it.each([
    ['GROK', 'https://api.x.ai/v1'], ['GROK', 'https://us.api.x.ai/v1/'],
    ['GROQ', 'https://api.groq.com/openai/v1/'],
  ] as const)('accepts %s official endpoint %s', (provider, endpoint) => {
    expect(() => assertProviderEndpoint(provider, endpoint)).not.toThrow();
  });
  it.each([
    'https://api.x.ai.evil.example/v1', 'https://api.groq.com.evil.example/openai/v1',
    'https://api.x.ai@evil.example/v1', 'http://api.x.ai/v1', 'https://api.x.ai:444/v1',
    'https://user:private-value@api.x.ai/v1', 'https://api.x.ai/v1?key=private-value',
    'https://api.x.ai/v1#private-value', 'https://api.x.ai/wrong-path', 'private-value',
  ])('rejects unsafe or unrelated URLs without exposing their contents: %s', endpoint => {
    for (const provider of ['GROK', 'GROQ'] as const) {
      try { assertProviderEndpoint(provider, endpoint); throw new Error('Expected rejection'); }
      catch (error) {
        expect(error).toMatchObject({ reason: 'ai-invalid-configuration', retryable: false });
        expect(String(error)).not.toContain('private-value');
      }
    }
  });
});

it('production API and worker defaults agree with each adapter and keep settings independent', async () => {
  const root = path.resolve(__dirname, '../../../../../../');
  const compose = parse(readFileSync(path.join(root, 'docker-compose.prod.yml'), 'utf8'), { merge: true });
  const env = compose.services.backend.environment;
  expect(env.GROK_BASE_URL).toBe('${GROK_BASE_URL:-https://api.x.ai/v1}');
  expect(env.GROQ_BASE_URL).toBe('${GROQ_BASE_URL:-https://api.groq.com/openai/v1}');
  expect(env.GROK_MODEL).toBe('${GROK_MODEL:-grok-4.7}');
  expect(env.GROQ_MODEL).toBe('${GROQ_MODEL:-openai/gpt-oss-120b}');
  expect(compose.services.worker.environment).toEqual(env);
  vi.resetModules();
  for (const name of ['GROK_BASE_URL', 'GROQ_BASE_URL', 'GROK_MODEL', 'GROQ_MODEL']) vi.stubEnv(name, undefined);
  const constants = await import('../../../utils/constants');
  expect(constants).toMatchObject({ GROK_BASE_URL: 'https://api.x.ai/v1', GROK_MODEL: 'grok-4.7',
    GROQ_BASE_URL: 'https://api.groq.com/openai/v1', GROQ_MODEL: 'openai/gpt-oss-120b' });
});
