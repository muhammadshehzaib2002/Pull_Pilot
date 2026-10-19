import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { chat, claude, gemini } = vi.hoisted(() => ({ chat: vi.fn(), claude: vi.fn(), gemini: vi.fn() }));
vi.mock('openai', () => ({ default: class { chat = { completions: { create: chat } }; } }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: claude }; } }));
vi.mock('@google/generative-ai', () => ({ GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: gemini }; } } }));
import { OpenAiProvider } from './openai.provider';
import { ClaudeProvider } from './claude.provider';
import { GrokProvider } from './grok.provider';
import { GroqProvider } from './groq.provider';
import { DeepSeekProvider } from './deepseek.provider';
import { OllamaProvider } from './ollama.provider';
import { GeminiProvider } from './gemini.provider';
import { promptByteLimit } from '../prompt-budget';
const providers = { OPENAI: OpenAiProvider, CLAUDE: ClaudeProvider, GROK: GrokProvider, GROQ: GroqProvider, DEEPSEEK: DeepSeekProvider, OLLAMA: OllamaProvider, GEMINI: GeminiProvider };
type Name = keyof typeof providers;
const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old()\n+next()';
function respond(name: Name, payload: unknown) {
  const text = JSON.stringify(payload);
  if (name === 'CLAUDE') claude.mockResolvedValueOnce({ content: [{ type: 'text', text }] });
  else if (name === 'GEMINI') gemini.mockResolvedValueOnce({ response: { text: () => text } });
  else chat.mockResolvedValueOnce({ choices: [{ message: { content: text } }] });
}
const calls = (name: Name) => name === 'CLAUDE' ? claude : name === 'GEMINI' ? gemini : chat;
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('AI_MAX_PROMPT_BYTES', '16000');
  for (const name of Object.keys(providers)) vi.stubEnv(`${name}_MAX_PROMPT_BYTES`, undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe.each(Object.keys(providers) as Name[])('%s bounded requests', name => {
  it('fits multibyte context without truncating the diff or owner rules and reports only numeric accounting', async () => {
    respond(name, { schemaVersion: 2, findings: [] });
    const receipt = vi.fn();
    await new providers[name]('test-key').analyzeCode(diff, ['REQUIRED_OWNER_RULE'], {
      files: [{ path: 'caller.ts', content: 'const value = "界";\n'.repeat(5000), reasons: ['caller'], hops: 1 }],
      droppedPaths: [], incomplete: false, treeTruncated: false,
    }, { onPromptBudget: receipt });
    const request = calls(name).mock.calls[0][0];
    const text = name === 'GEMINI' ? request : name === 'CLAUDE' ? request.system + request.messages[0].content
      : request.messages.map((m: { content: string }) => m.content).join('');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(16000);
    expect(text).toContain('REQUIRED_OWNER_RULE'); expect(text).toContain('next()'); expect(text).toContain('old()');
    expect(text).toContain('Missing source alone proves neither');
    expect(receipt).toHaveBeenCalledWith(expect.objectContaining({ limitBytes: 16000, contextLimited: true }));
    expect(JSON.stringify(receipt.mock.calls)).not.toContain('caller.ts');
    expect(calls(name)).toHaveBeenCalledOnce();
  });
  it('rejects evidence from a line omitted by the smaller request selection', async () => {
    respond(name, { schemaVersion: 2, findings: [{ issue: 'Concrete issue', suggestion: 'Restore it', evidence: {
      trigger: 'Supported', before: 'Old', after: 'New', fixPreserves: 'Contract', references: [
        { path: 'a.ts', side: 'after', lineNumber: 1, text: 'next()' },
        { path: 'caller.ts', side: 'context', lineNumber: 2, text: 'OMITTED_TARGET' },
      ],
    } }] });
    await expect(new providers[name]('test-key').analyzeCode(diff, [], {
      files: [{ path: 'caller.ts', content: 'x'.repeat(12000) + '\nOMITTED_TARGET', reasons: [], hops: 0 }],
      droppedPaths: [], incomplete: false, treeTruncated: false,
    })).rejects.toMatchObject({ reason: 'ai-invalid-response' });
    expect(calls(name)).toHaveBeenCalledOnce();
  });
  it.each(['review', 'auxiliary'])('rejects mandatory oversized %s input locally without an SDK attempt', async mode => {
    const provider = new providers[name]('test-key');
    const result = mode === 'review' ? provider.analyzeCode(diff, ['界'.repeat(6000)])
      : (provider as any).completeJson({ systemPrompt: '界'.repeat(6000), userPrompt: 'user' });
    await expect(result).rejects.toMatchObject({ reason: 'ai-prompt-too-large', retryable: false });
    expect(calls(name)).not.toHaveBeenCalled();
  });
});

it('provider settings may lower the deployment ceiling and invalid values fail closed', () => {
  vi.stubEnv('GROK_MAX_PROMPT_BYTES', '14000'); expect(promptByteLimit('GROK')).toBe(14000);
  vi.stubEnv('GROK_MAX_PROMPT_BYTES', '18000'); expect(promptByteLimit('GROK')).toBe(16000);
  for (const value of ['0', '-1', 'NaN', '16000.5', '1000000', '']) {
    vi.stubEnv('GROK_MAX_PROMPT_BYTES', value); expect(() => promptByteLimit('GROK')).toThrow();
  }
});
