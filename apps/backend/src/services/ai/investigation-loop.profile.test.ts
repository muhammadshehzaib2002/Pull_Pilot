import { describe, it, expect, vi } from 'vitest';
import { runInvestigation, INVESTIGATION_INSTRUCTIONS, type InvestigationTurn } from './investigation-loop';
import type { InvestigationOptions } from './investigation-types';
import { BaseAiProvider, type JsonCompletionRequest } from './providers/base.provider';
import { CHAT_LOOP_PROFILE } from '../pr-chat/prompt';

const toolTurn = (id: string): InvestigationTurn => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: 'read_file', input: { path: 'a.ts' } }] as never });
const finalTurn = (raw: unknown): InvestigationTurn => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(raw) }] as never });
const options = (over: Partial<InvestigationOptions> = {}): InvestigationOptions => ({
  execute: vi.fn(async () => ({ content: '{"data":{}}' })), checkpoint: (_s, run) => run(), beforeTurn: vi.fn(async () => {}), ...over });
const request = { systemPrompt: 'SYSTEM', userPrompt: 'USER', maxContextChars: 0 };

describe('investigation loop profile', () => {
  it('keeps the review defaults when no profile is given', async () => {
    const complete = vi.fn().mockResolvedValueOnce(finalTurn({ schemaVersion: 2, findings: [] }));
    const result = await runInvestigation({ provider: 'CLAUDE', request, options: options(), complete });
    expect(result.raw).toEqual({ schemaVersion: 2, findings: [] });
    expect(complete.mock.calls[0][1]).toBe('SYSTEM' + INVESTIGATION_INSTRUCTIONS);
  });

  it('applies the chat instructions, final schema and request cap', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(toolTurn('t1'))
      .mockResolvedValueOnce(toolTurn('t2'))
      .mockResolvedValueOnce(finalTurn({ schemaVersion: 1, intent: 'recheck' }));
    const result = await runInvestigation({ provider: 'CLAUDE', request, options: options({ profile: CHAT_LOOP_PROFILE }), complete });
    expect(result.raw).toEqual({ schemaVersion: 1, intent: 'recheck' });
    expect(complete).toHaveBeenCalledTimes(3);
    expect(complete.mock.calls[0][1]).toBe('SYSTEM' + CHAT_LOOP_PROFILE.instructions);
    // The third request is final: tools are withdrawn and the chat finalization prompt is sent.
    expect(complete.mock.calls[2][2]).toBe(false);
    const messages = complete.mock.calls[2][0];
    expect(messages.at(-1).content).toBe(CHAT_LOOP_PROFILE.finalTurnPrompt);
  });

  it('rejects a review-shaped final answer in a chat loop and vice versa', async () => {
    await expect(runInvestigation({ provider: 'CLAUDE', request, options: options({ profile: CHAT_LOOP_PROFILE }),
      complete: vi.fn().mockResolvedValue(finalTurn({ schemaVersion: 2, findings: [] })) })).rejects.toThrow(/invalid JSON|invalid response/i);
    await expect(runInvestigation({ provider: 'CLAUDE', request, options: options(),
      complete: vi.fn().mockResolvedValue(finalTurn({ schemaVersion: 1 })) })).rejects.toThrow(/invalid JSON|invalid response/i);
  });

  it('never exceeds the chat tool-call cap', async () => {
    const many: InvestigationTurn = { stop_reason: 'tool_use', content: Array.from({ length: 7 }, (_, i) =>
      ({ type: 'tool_use', id: `t${i}`, name: 'read_file', input: { path: 'a.ts' } })) as never };
    await expect(runInvestigation({ provider: 'CLAUDE', request, options: options({ profile: CHAT_LOOP_PROFILE }),
      complete: vi.fn().mockResolvedValue(many) })).rejects.toThrow(/stopped without a complete final review/);
  });

  it('cannot raise budgets above the review limits', async () => {
    const complete = vi.fn().mockResolvedValue(toolTurn('x'));
    const profile = { ...CHAT_LOOP_PROFILE, maxRequests: 50, maxToolCalls: 500 };
    let n = 0; complete.mockImplementation(async () => toolTurn(`t${n++}`));
    await expect(runInvestigation({ provider: 'CLAUDE', request, options: options({ profile }), complete })).rejects.toThrow();
    expect(complete.mock.calls.length).toBeLessThanOrEqual(5);
  });
});

class FakeProvider extends BaseAiProvider {
  json = vi.fn(async (_request: JsonCompletionRequest) => ({ schemaVersion: 1 }));
  tools = vi.fn(async () => ({ raw: { schemaVersion: 1, via: 'tools' }, maxContextChars: 0, verificationSources: [] }));
  constructor(withTools: boolean) { super('key'); if (withTools) (this as any).investigate = this.tools; }
  async analyzeCode() { return []; }
  protected completeJson(request: JsonCompletionRequest) { return this.json(request); }
}

describe('BaseAiProvider.answerPrChat', () => {
  it('uses one plain JSON request without tools', async () => {
    const provider = new FakeProvider(false);
    expect(provider.supportsInvestigation()).toBe(false);
    expect(await provider.answerPrChat({ systemPrompt: 's', userPrompt: 'u' }, options({ profile: CHAT_LOOP_PROFILE }))).toEqual({ schemaVersion: 1 });
    expect(provider.json).toHaveBeenCalledTimes(1);
  });

  it('runs the provider investigation loop when tools are offered, and requires a chat profile', async () => {
    const provider = new FakeProvider(true);
    expect(provider.supportsInvestigation()).toBe(true);
    expect(await provider.answerPrChat({ systemPrompt: 's', userPrompt: 'u' }, options({ profile: CHAT_LOOP_PROFILE }))).toEqual({ schemaVersion: 1, via: 'tools' });
    await expect(provider.answerPrChat({ systemPrompt: 's', userPrompt: 'u' }, options())).rejects.toThrow(/misconfigured/);
    expect(provider.json).not.toHaveBeenCalled();
  });

  it('is implemented by every bundled provider', async () => {
    const { AiProviderFactory } = await import('./ai-factory');
    for (const name of ['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ', 'DEEPSEEK', 'OLLAMA'] as const)
      expect(AiProviderFactory.getProvider(name, 'test-key').supportsInvestigation()).toBe(true);
  });
});
