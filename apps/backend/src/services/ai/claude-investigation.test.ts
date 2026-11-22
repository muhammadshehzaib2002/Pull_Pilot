import { beforeEach, describe, expect, it, vi } from 'vitest';
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create }; } }));
import { ClaudeProvider } from './providers/claude.provider';
import { investigationEnabled, type InvestigationOptions } from './investigation-types';
import { createReviewInvestigationTools } from '../review-investigation-tools';
import { reviewEvidenceReferences } from './review-evidence-references';

const diff = 'diff --git a/pay.ts b/pay.ts\n--- a/pay.ts\n+++ b/pay.ts\n@@ -1 +1 @@\n-return pay(user.id);\n+return pay();';
const final = (raw: unknown = { schemaVersion: 2, findings: [] }) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(raw) }], usage: { input_tokens: 100, output_tokens: 20 } });
const tool = (name = 'read_file', input: unknown = { path: 'caller.ts' }, id = 'tool-1') => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 100, output_tokens: 20 } });
function options() {
  const saved = new Map<string, unknown>();
  const execute = vi.fn(async () => ({ content: '{"path":"caller.ts","lines":[{"line":1,"text":"pay(user.id)"}]}' }));
  const beforeTurn = vi.fn(async () => {}), onComplete = vi.fn();
  const value: InvestigationOptions = { execute, beforeTurn, onComplete,
    checkpoint: async <T>(step: string, run: () => Promise<T>) => {
      if (saved.has(step)) return structuredClone(saved.get(step)) as T;
      const value = await run(); saved.set(step, structuredClone(value)); return value;
    } };
  return { value, saved, execute, beforeTurn, onComplete };
}
beforeEach(() => { vi.resetAllMocks(); });
describe('hosted Claude investigation loop', () => {
  it('includes actual numbered tool reads in the separate verifier and checkpoints its verdict', async () => {
    vi.stubEnv('REVIEW_FINDING_VERIFICATION_ENABLED', 'true');
    try {
      const o = options();
      o.value.execute = vi.fn(async () => ({ content: JSON.stringify({ snapshot: 'frozen', data: {
        path: 'caller.ts', lines: [{ line: 1, text: 'pay(user.id)' }],
      } }) }));
      const candidate = { filePath: 'pay.ts', lineNumber: 1, agentType: 'BUG', priority: 'HIGH', issue: 'A hypothetical payment regression.', suggestion: 'Restore the argument.' };
      const evidence = { trigger: 'A supported request.', before: 'Payment has an identity.', after: 'The argument is removed.',
        fixPreserves: 'Preserve identity.', references: [{ id: [...reviewEvidenceReferences(diff).keys()][0]! }] };
      create.mockResolvedValueOnce(tool()).mockResolvedValueOnce(final({ schemaVersion: 2, findings: [{ ...candidate, evidence }] }))
        .mockImplementationOnce(async request => final({ schemaVersion: 1, decisions: [{
          candidateId: /"candidateId":"(c1_[a-f0-9]+)"/.exec(request.messages[0].content)![1],
          verdict: 'REJECTED', reason: 'The supplied caller contradicts the proposed failure.', remedy: 'KEEP',
          references: [{ path: 'caller.ts', side: 'head', lineNumber: 1, text: 'pay(user.id)' }],
        }] }));
      const usage = vi.fn();
      const provider = new ClaudeProvider('fixture');
      await expect(provider.analyzeCode(diff, [], undefined, { investigation: o.value, onUsage: usage })).resolves.toEqual([]);
      expect(JSON.stringify(create.mock.calls[2]![0].messages)).toContain('investigationSource');
      expect(usage).toHaveBeenCalledTimes(3);
      expect(o.saved.has('VERIFY')).toBe(true);
      await expect(provider.analyzeCode(diff, [], undefined, { investigation: o.value })).resolves.toEqual([]);
      expect(create).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllEnvs(); }
  });
  it('runs real find/search/read tools before final findings and accounts for every model call', async () => {
    const o = options(), usage = vi.fn();
    const github = { getTree: vi.fn(async () => ({ truncated: false, files: [{ path: 'caller.ts', size: 12, mode: '100644', blobSha: 'b'.repeat(40) }] })),
      getFileContent: vi.fn(async () => 'pay(user.id)') };
    o.value.execute = createReviewInvestigationTools({ github, owner: 'owner', repo: 'repo', headSha: 'a'.repeat(40), ignore: [], beforeRead: o.beforeTurn });
    create.mockResolvedValueOnce(tool('find_files', { query: 'caller' })).mockResolvedValueOnce(tool('search_code', { query: 'pay' }, 'tool-2'))
      .mockResolvedValueOnce(tool('read_file', { path: 'caller.ts', startLine: 1, endLine: 1 }, 'tool-3')).mockResolvedValueOnce(final());
    const provider = new ClaudeProvider('fixture');
    expect(await provider.analyzeCode(diff, ['Preserve payment identity'], undefined, { investigation: o.value, onUsage: usage })).toEqual([]);
    expect(create).toHaveBeenCalledTimes(4); expect(usage).toHaveBeenCalledTimes(4);
    expect(github.getFileContent).toHaveBeenCalledTimes(1);
    const last = create.mock.calls[3][0];
    expect(last.system).toContain('Preserve payment identity');
    expect(last.system).toContain('UNTRUSTED DATA');
    expect(JSON.stringify(last.messages)).toContain('pay(user.id)');
    expect(create.mock.calls.every(call => call[1].signal instanceof AbortSignal)).toBe(true);
    expect(o.onComplete).toHaveBeenLastCalledWith({ version: 1, status: 'COMPLETE', requests: 4, toolCalls: 3, reasons: [] });
  });
  it('lists related files by path instead of sending them, and accepts a citation only of what was shown or read', async () => {
    const context = { files: [{ path: 'caller.ts', content: 'RELATED_BODY_MARKER\npay(user.id)', reasons: ['imports changed file'], hops: 1 }],
      droppedPaths: [], treeTruncated: false, incomplete: false,
      changedSource: [{ path: 'pay.ts', startLine: 1, endLine: 80, totalLines: 80,
        content: ['return pay();', ...Array.from({ length: 79 }, (_, i) => `const filler_${i + 2} = ${i + 2};`)].join('\n') }] };
    const [removed] = [...reviewEvidenceReferences(diff).values()];
    const finding = (references: unknown[]) => ({ schemaVersion: 2, findings: [{ filePath: 'pay.ts', lineNumber: 1, anchorId: null, anchorText: '',
      agentType: 'BUG', priority: 'HIGH', issue: 'Payments lose the user.', suggestion: 'Pass user.id again.',
      evidence: { trigger: 'Any payment.', before: 'Paid for the user.', after: 'Pays without one.', fixPreserves: 'Other calls keep working.', references } }] });
    const o = options();
    create.mockResolvedValueOnce(final(finding([{ id: removed!.id }])));
    const findings = await new ClaudeProvider('fixture').analyzeCode(diff, [], context, { investigation: o.value, verifyFindings: false });
    expect(findings).toHaveLength(1);
    const first = JSON.stringify(create.mock.calls[0]![0].messages[0]);
    expect(first).not.toContain('RELATED_BODY_MARKER');
    expect(first).toContain('caller.ts  (why: imports changed file)');
    expect(first).toContain('read them with read_file or search_code');
    expect(first).toContain('1: return pay();');
    // Changed-file source is kept near the change only; the rest can be read with the tools.
    expect(first).toContain('21: const filler_21 = 21;');
    expect(first).not.toContain('22: const filler_22');
    expect(first).toContain('Changed-file source is partial');
    // A related line the model was never shown is not supplied source.
    create.mockResolvedValueOnce(final(finding([{ id: removed!.id }, { path: 'caller.ts', side: 'context', lineNumber: 1, text: 'RELATED_BODY_MARKER' }])));
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], context, { investigation: options().value, verifyFindings: false }))
      .rejects.toMatchObject({ validationCode: 'reference-not-supplied' });
    // Without tools the same file is supplied up front, as before.
    create.mockResolvedValueOnce(final());
    await new ClaudeProvider('fixture').analyzeCode(diff, [], context, { verifyFindings: false });
    expect(JSON.stringify(create.mock.calls.at(-1)![0].messages[0])).toContain('RELATED_BODY_MARKER');
  });
  it('replays saved turns and tool results after an explicit rate rejection without repeating completed work', async () => {
    const o = options(); create.mockResolvedValueOnce(tool()).mockRejectedValueOnce({ status: 429 });
    const provider = new ClaudeProvider('fixture');
    await expect(provider.analyzeCode(diff, [], undefined, { investigation: o.value })).rejects.toMatchObject({ reason: 'ai-rate-limited' });
    create.mockResolvedValueOnce(final());
    expect(await provider.analyzeCode(diff, [], undefined, { investigation: o.value })).toEqual([]);
    expect(create).toHaveBeenCalledTimes(3); expect(o.execute).toHaveBeenCalledOnce();
    expect(o.saved.has('TURN:0')).toBe(true); expect(o.saved.has('TOOLS:0')).toBe(true);
  });
  it('forces a final answer after four investigation turns and reports partial investigation', async () => {
    const o = options();
    for (let i = 0; i < 4; i++) create.mockResolvedValueOnce(tool('read_file', { path: 'caller.ts' }, `tool-${i}`));
    create.mockResolvedValueOnce(final());
    await new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value });
    expect(create).toHaveBeenCalledTimes(5);
    expect(create.mock.calls[4][0].tool_choice).toEqual({ type: 'none' });
    expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PARTIAL', reasons: ['TURN_LIMIT'] }));
  });
  it('asks for the final answer when little time is left instead of failing the group', async () => {
    const o = options(); let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      create.mockImplementationOnce(async () => { now += 100_000; return tool(); }).mockResolvedValueOnce(final());
      await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value })).resolves.toEqual([]);
      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[1][0].tool_choice).toEqual({ type: 'none' });
      expect(JSON.stringify(create.mock.calls[1][0].messages)).toContain('Investigation budget reached');
      expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PARTIAL', reasons: ['TIME_LIMIT'] }));
      // A longer deadline (benchmark transports) keeps the same elapsed time an ordinary turn.
      const longer = options(); longer.value.deadlineMs = 600_000;
      create.mockImplementationOnce(async () => { now += 100_000; return tool(); }).mockResolvedValueOnce(final());
      await new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: longer.value });
      expect(create.mock.calls[3][0].tool_choice).toEqual({ type: 'auto' });
      const invalid = options(); invalid.value.deadlineMs = 5;
      await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: invalid.value })).rejects.toMatchObject({ reason: 'ai-invalid-configuration' });
    } finally { clock.mockRestore(); }
  });
  it('passes remaining output space to later tools so useful smaller results survive', async () => {
    const o = options(); let count = 0;
    o.value.execute = vi.fn(async (_name, _args, _signal, budget) => {
      count++;
      if (count <= 3) { expect(budget?.maxOutputBytes).toBe(8192); return { content: 'x'.repeat(7800) }; }
      expect(budget?.maxOutputBytes).toBe(600);
      return { content: 'USEFUL_FINAL_EXCERPT' };
    });
    create.mockResolvedValueOnce({ stop_reason: 'tool_use', content: Array.from({ length: 4 }, (_, i) => ({ type: 'tool_use', id: `page-${i}`, name: 'read_file', input: { path: 'caller.ts' } })) })
      .mockResolvedValueOnce(final());
    await new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value });
    expect(count).toBe(4);
    expect(JSON.stringify(create.mock.calls[1][0].messages)).toContain('USEFUL_FINAL_EXCERPT');
    expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'COMPLETE', reasons: [] }));
  });
  it('marks the exact tool-call limit partial and never executes an oversized batch', async () => {
    const o = options();
    const batch = (n: number) => ({ stop_reason: 'tool_use', content: Array.from({ length: n }, (_, i) => ({ type: 'tool_use', id: `tool-${i}`, name: 'read_file', input: { path: 'caller.ts' } })) });
    create.mockResolvedValueOnce(batch(12)).mockResolvedValueOnce(final());
    await new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value });
    expect(o.execute).toHaveBeenCalledTimes(12);
    expect(create.mock.calls[1][0].tool_choice).toEqual({ type: 'none' });
    expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PARTIAL', reasons: ['TOOL_LIMIT'] }));
    const invalid = options(); create.mockResolvedValueOnce(batch(13));
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: invalid.value })).rejects.toMatchObject({ reason: 'ai-investigation-incomplete' });
    expect(invalid.execute).not.toHaveBeenCalled();
  });
  it('never marks a truncated answer or malformed/tool-only final turn as a clean review', async () => {
    const o = options(); create.mockResolvedValueOnce({ ...final(), stop_reason: 'max_tokens' });
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value })).rejects.toMatchObject({ reason: 'ai-response-truncated' });
    expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PARTIAL', reasons: ['INTERRUPTED'] }));
    create.mockResolvedValueOnce(final([]));
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: options().value })).rejects.toMatchObject({ reason: 'ai-invalid-response' });
  });
  it('does not dispatch after cancellation, does not weaken prompt limits, and defaults on', async () => {
    expect(investigationEnabled('CLAUDE', {})).toBe(true);
    expect(investigationEnabled('CLAUDE', { REVIEW_INVESTIGATION_ENABLED: 'false' })).toBe(false);
    expect(investigationEnabled('CLAUDE', { REVIEW_INVESTIGATION_ENABLED: 'true' })).toBe(true);
    expect(investigationEnabled('OPENAI', {})).toBe(true);
    expect(investigationEnabled('UNKNOWN', {})).toBe(false);
    expect(() => investigationEnabled('CLAUDE', { REVIEW_INVESTIGATION_ENABLED: 'yes' })).toThrowError(expect.objectContaining({ reason: 'ai-invalid-configuration' }));
    const abort = new AbortController(); abort.abort();
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: options().value, signal: abort.signal })).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
    vi.stubEnv('CLAUDE_MAX_PROMPT_BYTES', '1024');
    try { await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: options().value })).rejects.toMatchObject({ reason: 'ai-prompt-too-large' }); }
    finally { vi.unstubAllEnvs(); }
    expect(create).not.toHaveBeenCalled();
  });
  it('keeps ordinary Claude reviews unchanged when no hosted toolkit is supplied', async () => {
    create.mockResolvedValueOnce(final());
    expect(await new ClaudeProvider('fixture').analyzeCode(diff)).toEqual([]);
    expect(create.mock.calls[0][0].tools).toBeUndefined();
  });
  it('cancels an in-flight model request even when the mocked SDK does not honor cancellation', async () => {
    const o = options(), abort = new AbortController();
    let dispatched!: () => void;
    const ready = new Promise<void>(resolve => { dispatched = resolve; });
    create.mockImplementationOnce(() => { dispatched(); return new Promise(() => {}); });
    const pending = new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value, signal: abort.signal });
    const assertion = expect(pending).rejects.toMatchObject({ reason: 'ai-request-unconfirmed' });
    await ready; abort.abort(); await assertion;
    expect(create).toHaveBeenCalledOnce();
    expect(o.onComplete).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PARTIAL', reasons: ['INTERRUPTED'] }));
  });
  it('still rejects findings on unchanged background files even after the model reads them', async () => {
    const o = options();
    create.mockResolvedValueOnce(tool()).mockResolvedValueOnce(final({ schemaVersion: 2, findings: [{ filePath: 'caller.ts', lineNumber: 1,
      agentType: 'BUG', priority: 'HIGH', issue: 'Invented background issue', suggestion: 'Change it',
      evidence: { trigger: 'x', before: 'x', after: 'x', fixPreserves: 'x', references: [{ path: 'caller.ts', side: 'after', lineNumber: 1, text: 'pay(user.id)' }] } }] }));
    await expect(new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value })).rejects.toMatchObject({ reason: 'ai-invalid-response' });
  });
  it('preserves actionable changed-line findings supported by newly read caller code', async () => {
    const o = options();
    create.mockResolvedValueOnce(tool()).mockResolvedValueOnce(final({ schemaVersion: 2, findings: [{ filePath: 'pay.ts', lineNumber: 1,
      anchorId: null, anchorText: '', agentType: 'BUG', priority: 'HIGH', issue: 'The changed call drops the required user identifier.', suggestion: 'Keep passing user.id.',
      evidence: { trigger: 'The shown caller passes user.id.', before: 'The identifier was passed.', after: 'The changed call passes no identifier.', fixPreserves: 'Pass the original user identifier.',
        references: [{ id: [...reviewEvidenceReferences(diff).values()].find(ref => ref.side === 'after')!.id }] } }] }));
    const result = await new ClaudeProvider('fixture').analyzeCode(diff, [], undefined, { investigation: o.value });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ filePath: 'pay.ts', priority: 'HIGH', evidence: { references: [expect.objectContaining({ path: 'pay.ts', lineNumber: 1 })] } });
  });
});
