import { describe, expect, it, vi } from 'vitest';
import { runClaudeInvestigation } from './claude-investigation';

const thinking = { type: 'thinking', thinking: '', signature: 'opaque' };
const request = { systemPrompt: 'review', userPrompt: 'diff', maxContextChars: 1000 };
const options = () => ({ beforeTurn: vi.fn(async () => {}), checkpoint: <T>(_step: string, run: () => Promise<T>) => run(),
  execute: vi.fn(async () => ({ content: '{}' })), onComplete: vi.fn() });

describe('Claude thinking blocks during investigation', () => {
  it('accepts them and sends them back unchanged', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 'a', name: 'read_file', input: { path: 'a.ts' } }] })
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [thinking, { type: 'text', text: '{"schemaVersion":2,"findings":[]}' }] });
    const result = await runClaudeInvestigation({ request, options: options(), complete });
    expect(result.raw).toEqual({ schemaVersion: 2, findings: [] });
    expect(complete.mock.calls[1]![0]).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'assistant', content: expect.arrayContaining([thinking]) })]));
  });
  it('still rejects unknown block types', async () => {
    const complete = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'image' }] });
    await expect(runClaudeInvestigation({ request, options: options(), complete })).rejects.toMatchObject({ reason: 'ai-invalid-response' });
  });
});
