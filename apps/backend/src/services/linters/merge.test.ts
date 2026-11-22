import { describe, expect, it } from 'vitest';
import { applyLinterSeverityPolicy, foldLinterFindings } from './merge';
import { lintersEnabled, linterBudgetMs, createLinterExecutor } from './settings';
import { AiRequestError } from '../ai/ai-request-policy';
import type { AiSuggestion } from '../ai/finding-taxonomy';

const finding = (over: Partial<AiSuggestion & { ruleKey: string }>): AiSuggestion & { ruleKey?: string } => ({
  filePath: 'a.py', lineNumber: 3, agentType: 'BUG', priority: 'MEDIUM', issue: 'AI says x', suggestion: 's', source: 'LLM', ...over,
});

describe('linter findings in the review', () => {
  it('folds a linter result on the same line and family into the AI finding as corroboration', () => {
    const ai = finding({});
    const lint = finding({ source: 'LINTER', issue: '[Ruff] F821: Undefined name', ruleKey: 'linter:ruff:F821', priority: 'LOW' });
    const out = foldLinterFindings([ai], [lint]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ issue: 'AI says x', sources: ['LLM', 'LINTER'], ruleKeys: ['linter:ruff:F821'] });
  });

  it('keeps linter results on other lines, other families and whole-file results', () => {
    const ai = finding({ agentType: 'SECURITY' });
    const lints = [finding({ source: 'LINTER', ruleKey: 'linter:ruff:F821' }), finding({ source: 'LINTER', lineNumber: 9, ruleKey: 'linter:ruff:B006' }),
      finding({ source: 'LINTER', lineNumber: 0, ruleKey: 'linter:x:y' })];
    expect(foldLinterFindings([ai], lints)).toHaveLength(4);
  });

  it('does not mutate its inputs', () => {
    const ai = finding({});
    foldLinterFindings([ai], [finding({ source: 'LINTER', ruleKey: 'linter:ruff:F821' })]);
    expect(ai.sources).toBeUndefined();
  });

  it('applies min_severity to quality results but never to security results', () => {
    const items = [finding({ priority: 'INFO', agentType: 'STYLE' }), finding({ priority: 'LOW' }), finding({ priority: 'LOW', agentType: 'SECURITY' })];
    expect(applyLinterSeverityPolicy(items, 'medium').map(f => f.agentType)).toEqual(['SECURITY']);
    expect(applyLinterSeverityPolicy(items, 'low')).toHaveLength(2);
    expect(applyLinterSeverityPolicy(items, 'info')).toHaveLength(3);
  });
});

describe('operator settings', () => {
  it('defaults REVIEW_LINTERS_ENABLED to true and fails on invalid values like the other REVIEW_*_ENABLED settings', () => {
    expect(lintersEnabled({})).toBe(true);
    expect(lintersEnabled({ REVIEW_LINTERS_ENABLED: 'true' })).toBe(true);
    expect(lintersEnabled({ REVIEW_LINTERS_ENABLED: 'false' })).toBe(false);
    for (const value of ['0', 'no', 'TRUE', '']) {
      expect(() => lintersEnabled({ REVIEW_LINTERS_ENABLED: value })).toThrow(AiRequestError);
    }
  });

  it('bounds the total linter time budget', () => {
    expect(linterBudgetMs({})).toBe(240_000);
    expect(linterBudgetMs({ LINTERS_TOTAL_TIMEOUT_MS: '60000' })).toBe(60_000);
    expect(linterBudgetMs({ LINTERS_TOTAL_TIMEOUT_MS: '5' })).toBe(240_000);
    expect(linterBudgetMs({ LINTERS_TOTAL_TIMEOUT_MS: 'abc' })).toBe(240_000);
  });

  it('uses the isolated runner when LINTER_RUNNER_URL is set', async () => {
    const remote = createLinterExecutor({ LINTER_RUNNER_URL: 'http://127.0.0.1:9' });
    const result = await remote({ tool: { id: 'ruff' } as any, files: [['a.py', 'x']], timeoutMs: 500 });
    expect(result[0].status).toBe('UNAVAILABLE');
  });
});
